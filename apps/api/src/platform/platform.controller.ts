import {
  BadRequestException, Body, ConflictException, Controller, Get, HttpCode, HttpStatus,
  NotFoundException, Param, ServiceUnavailableException, ParseUUIDPipe, Patch, Post, Query,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiTags } from '@nestjs/swagger';
import { ClubStatus, Prisma, StaffRole } from '@prisma/client';
import {
  clubAccessState,
  actionReason,
  createPlatformClubSchema,
  issueLicenseSchema,
  platformClubsQuerySchema,
  positiveTiyinSchema,
  updatePlatformClubSchema,
  type CreatePlatformClubInput,
  type IssueLicenseInput,
  type PlatformClubsQuery,
  type UpdatePlatformClubInput,
} from '@clubpass/shared';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import type { AdminPrincipal } from '../auth/auth.types';
import type { Env } from '../config/env';
import { CurrentAdmin, SuperAdminAuth } from '../auth/decorators';
import { hashPassword } from '../auth/password';
import { ApiZodBody, ApiZodQuery, ZodValidationPipe } from '../common/zod';
import { GlavniyService } from '../glavniy/glavniy.service';
import { LicenseIssuer } from '../local/license-issuer';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { ClubStatsService, statsDto } from './club-stats.service';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Ko'rsatkichlar oynasi: oxirgi 30 kun */
const WINDOW_DAYS = 30;
const walletDepositSchema = z.object({
  amount: positiveTiyinSchema,
  requestId: z.uuid(),
  reason: actionReason,
});
const settlementQuerySchema = z.object({
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
});

const platformClubSelect = {
  id: true,
  name: true,
  address: true,
  status: true,
  trialEndsAt: true,
  contactPhone: true,
  platformNote: true,
  hosting: true,
  localServerId: true,
  licenseExpiresAt: true,
  commissionBps: true,
  walletFundingBalance: true,
  createdAt: true,
  owner: { select: { id: true, login: true, firstName: true } },
} as const;

/**
 * Platforma (super admin): barcha klublar, ularning holati, sinov muddati va komissiyasi.
 * Klub to'xtatilsa yoki muddati tugasa — panel, agent ulanishi va yangi sessiyalar bloklanadi,
 * ochiq sessiyalar odatdagidek tugaydi.
 */
@ApiTags('platform')
@Controller('platform')
@SuperAdminAuth()
export class PlatformController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stats: ClubStatsService,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly config: ConfigService<Env, true>,
    private readonly licenses: LicenseIssuer,
    private readonly glavniy: GlavniyService,
  ) {}

  @Get('clubs')
  async clubs(@Query(new ZodValidationPipe(platformClubsQuerySchema)) query: PlatformClubsQuery) {
    const now = this.clock.now();
    const q = query.q;
    const where: Prisma.ClubWhereInput = q
      ? {
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { contactPhone: { contains: q } },
            { owner: { login: { contains: q, mode: 'insensitive' } } },
          ],
        }
      : {};
    const clubs = await this.prisma.club.findMany({
      where,
      select: platformClubSelect,
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    const since = new Date(now.getTime() - WINDOW_DAYS * DAY_MS);
    const ids = clubs.map((c) => c.id);
    const [stats, settlements] = await Promise.all([
      this.stats.forClubs(ids, since),
      this.stats.settlementForClubs(ids, since, now),
    ]);
    return clubs
      .map((c) => {
        const s = stats.get(c.id)!;
        return {
          ...c,
          accessState: clubAccessState(c, now),
          stats: statsDto(s),
          commission: settlements.get(c.id)!.commission,
        };
      })
      .filter((c) => !query.status || c.accessState === query.status);
  }

  /** Umumiy ko'rsatkichlar (oxirgi 30 kun). */
  @Get('stats')
  async summary() {
    const now = this.clock.now();
    const clubs = await this.prisma.club.findMany({
      select: { id: true, status: true, trialEndsAt: true },
    });
    const ids = clubs.map((c) => c.id);
    const since = new Date(now.getTime() - WINDOW_DAYS * DAY_MS);
    const [stats, settlements] = await Promise.all([
      this.stats.forClubs(ids, since),
      this.stats.settlementForClubs(ids, since, now),
    ]);
    const byState: Record<string, number> = { ACTIVE: 0, TRIAL: 0, TRIAL_EXPIRED: 0, SUSPENDED: 0 };
    let revenue = 0n;
    let commission = 0n;
    let pcs = 0;
    let online = 0;
    let activeSessions = 0;
    for (const c of clubs) {
      byState[clubAccessState(c, now)]!++;
      const s = stats.get(c.id)!;
      revenue += s.revenue;
      commission += settlements.get(c.id)!.commission;
      pcs += s.pcs.total;
      online += s.pcs.online;
      activeSessions += s.activeSessions;
    }
    return {
      clubs: { total: clubs.length, ...byState },
      pcs: { total: pcs, online },
      activeSessions,
      windowDays: WINDOW_DAYS,
      revenue: revenue.toString(),
      commission: commission.toString(),
    };
  }

  /**
   * Yangi klub egasi (login/parol) va uning klubi: TRIAL (sinov kunlari bilan) yoki darhol ACTIVE.
   * Egasi keyin o'zi kiradi va parolini almashtiradi.
   */
  @Post('clubs')
  @ApiZodBody(createPlatformClubSchema)
  async create(
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(createPlatformClubSchema)) body: CreatePlatformClubInput,
  ) {
    const passwordHash = await hashPassword(body.password);
    const now = this.clock.now();
    const trialDays = body.trialDays ?? this.config.getOrThrow('CLUB_TRIAL_DAYS', { infer: true });
    try {
      const club = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { login: body.login, passwordHash, firstName: body.firstName },
        });
        const created = await tx.club.create({
          data: {
            name: body.clubName,
            address: body.address || null,
            ownerId: user.id,
            status: body.status as ClubStatus,
            hosting: body.hosting,
            trialEndsAt:
              body.status === 'TRIAL' ? new Date(now.getTime() + trialDays * DAY_MS) : null,
            contactPhone: body.phone,
          },
          select: platformClubSelect,
        });
        await tx.staff.create({
          data: { clubId: created.id, userId: user.id, role: StaffRole.OWNER },
        });
        await this.audit.record({
          clubId: created.id, actorId: admin.userId, action: 'platform.createClub',
          targetType: 'club', targetId: created.id,
          data: { login: body.login, status: body.status, hosting: body.hosting },
        }, tx);
        return created;
      });
      return { ...club, accessState: clubAccessState(club, now) };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('Bu login band');
      }
      throw err;
    }
  }

  @Patch('clubs/:clubId')
  @ApiZodBody(updatePlatformClubSchema)
  async update(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(updatePlatformClubSchema)) body: UpdatePlatformClubInput,
  ) {
    if (body.hosting !== undefined && body.hosting !== 'GLAVNIY') {
      const { linked } = await this.glavniy.status(clubId);
      if (linked) {
        throw new ConflictException(
          "Klub glavniy kompyuterga bog'langan. Avval klub egasi panelidan bog'lanishni uzing",
        );
      }
    }
    const data: Prisma.ClubUpdateInput = {
      ...(body.status !== undefined && { status: body.status as ClubStatus }),
      ...(body.trialEndsAt !== undefined && {
        trialEndsAt: body.trialEndsAt ? new Date(body.trialEndsAt) : null,
      }),
      ...(body.commissionBps !== undefined && { commissionBps: body.commissionBps }),
      ...(body.platformNote !== undefined && { platformNote: body.platformNote }),
      ...(body.hosting !== undefined && { hosting: body.hosting }),
    };
    const club = await this.prisma.club.update({
      where: { id: clubId },
      data,
      select: platformClubSelect,
    });
    if (body.status !== undefined || body.trialEndsAt !== undefined) {
      this.realtime.disconnectClubAdmins(clubId);
    }
    return { ...club, accessState: clubAccessState(club, this.clock.now()) };
  }

  /** Glavniy kompyuter bilan aloqa holati */
  @Get('clubs/:clubId/glavniy')
  glavniyStatus(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.glavniy.status(clubId);
  }

  /** Bir martalik bog'lash kodi: klubdagi glavniy kompyuterda kiritiladi */
  @Post('clubs/:clubId/glavniy/link-code')
  createGlavniyCode(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.glavniy.createCode(clubId);
  }

  /** Oflayn klub uchun litsenziya kaliti. Kalit saqlanmaydi — klub egasi uni o'z panelida kiritadi. */
  @Post('clubs/:clubId/license')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(issueLicenseSchema)
  async issueLicense(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(issueLicenseSchema)) body: IssueLicenseInput,
  ) {
    const club = await this.prisma.club.findUnique({
      where: { id: clubId },
      select: { name: true, hosting: true },
    });
    if (!club) throw new NotFoundException('Klub topilmadi');
    if (club.hosting !== 'OFFLINE') throw new ConflictException('Avval klubni «Oflayn»ga o‘tkazing');
    if (!this.licenses.enabled) {
      throw new ServiceUnavailableException('LICENSE_PRIVATE_KEY_FILE sozlanmagan');
    }
    const now = this.clock.now();
    // Kun oxirigacha, Toshkent vaqtida
    const expiresAt = new Date(body.until + 'T23:59:59+05:00');
    if (expiresAt <= now) throw new BadRequestException("Muddat o'tib ketgan sana");
    const key = this.licenses.issue({
      serverId: body.serverId,
      club: club.name.slice(0, 120),
      issuedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
    });
    // Audit yozuvini interceptor qo'shadi (`platform.issueLicense`)
    await this.prisma.club.update({
      where: { id: clubId },
      data: { localServerId: body.serverId, licenseExpiresAt: expiresAt },
    });
    return { key, expiresAt };
  }

  @Post('clubs/:clubId/wallet-funding')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(walletDepositSchema)
  async fundWallet(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(walletDepositSchema)) body: z.infer<typeof walletDepositSchema>,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const club = await tx.club.findUnique({ where: { id: clubId }, select: { id: true } });
      if (!club) throw new NotFoundException('Klub topilmadi');
      const inserted = await tx.clubWalletDeposit.createMany({
        data: { id: body.requestId, clubId, actorId: admin.userId, amount: body.amount, reason: body.reason },
        skipDuplicates: true,
      });
      if (!inserted.count) {
        const previous = await tx.clubWalletDeposit.findUniqueOrThrow({ where: { id: body.requestId } });
        if (previous.clubId !== clubId || previous.amount !== body.amount || previous.reason !== body.reason) {
          throw new ConflictException("So'rov identifikatori boshqa amal uchun ishlatilgan");
        }
        return tx.club.findUniqueOrThrow({
          where: { id: clubId }, select: { walletFundingBalance: true },
        });
      }
      const updated = await tx.club.updateMany({
        where: { id: clubId, status: ClubStatus.ACTIVE },
        data: { walletFundingBalance: { increment: body.amount } },
      });
      if (updated.count !== 1) throw new ConflictException('Zaxira faqat faol klubga beriladi');
      await this.audit.record({
        clubId, actorId: admin.userId, action: 'platform.fundWallet', targetType: 'club',
        targetId: clubId, data: { amount: body.amount, depositId: body.requestId },
        reason: body.reason, suspicious: true,
      }, tx);
      return tx.club.findUniqueOrThrow({
        where: { id: clubId }, select: { walletFundingBalance: true },
      });
    });
  }

  @Get('clubs/:clubId/settlement')
  @ApiZodQuery(settlementQuerySchema)
  async settlement(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Query(new ZodValidationPipe(settlementQuerySchema)) query: z.infer<typeof settlementQuerySchema>,
  ) {
    const from = new Date(query.from);
    const to = new Date(query.to);
    const duration = to.getTime() - from.getTime();
    if (!Number.isFinite(duration) || duration <= 0 || duration > 366 * DAY_MS) {
      throw new BadRequestException("Hisob davri 1 yildan oshmasligi kerak");
    }
    if (!await this.prisma.club.count({ where: { id: clubId } })) {
      throw new NotFoundException('Klub topilmadi');
    }
    const totals = await this.stats.settlementForClubs([clubId], from, to);
    return { clubId, from, to, ...totals.get(clubId)! };
  }
}
