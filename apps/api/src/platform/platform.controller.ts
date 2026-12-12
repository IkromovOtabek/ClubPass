import {
  BadRequestException, Body, ConflictException, Controller, Get, HttpCode, HttpStatus,
  NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ClubStatus, Prisma } from '@prisma/client';
import {
  clubAccessState,
  actionReason,
  platformClubsQuerySchema,
  positiveTiyinSchema,
  updatePlatformClubSchema,
  type PlatformClubsQuery,
  type UpdatePlatformClubInput,
} from '@clubpass/shared';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import type { AdminPrincipal } from '../auth/auth.types';
import { CurrentAdmin, SuperAdminAuth } from '../auth/decorators';
import { ApiZodBody, ApiZodQuery, ZodValidationPipe } from '../common/zod';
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

  @Patch('clubs/:clubId')
  @ApiZodBody(updatePlatformClubSchema)
  async update(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(updatePlatformClubSchema)) body: UpdatePlatformClubInput,
  ) {
    const data: Prisma.ClubUpdateInput = {
      ...(body.status !== undefined && { status: body.status as ClubStatus }),
      ...(body.trialEndsAt !== undefined && {
        trialEndsAt: body.trialEndsAt ? new Date(body.trialEndsAt) : null,
      }),
      ...(body.commissionBps !== undefined && { commissionBps: body.commissionBps }),
      ...(body.platformNote !== undefined && { platformNote: body.platformNote }),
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
