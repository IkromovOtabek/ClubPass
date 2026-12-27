import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ClubStatus, Prisma, StaffRole } from '@prisma/client';
import {
  ServerToAgentEvent,
  backgroundAssetId,
  clubAccessState,
  createBranchSchema,
  updateClubSchema,
  type CreateBranchInput,
  type UpdateClubInput,
  parsePcSecurity,
} from '@clubpass/shared';
import { ANY_STAFF, AdminAuth, CurrentAdmin, MANAGERS } from '../auth/decorators';
import type { AdminPrincipal } from '../auth/auth.types';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { zonedDayStart } from '../common/zoned-date';
import { ClockService } from '../infra/infra.module';
import { ClubStatsService, statsDto } from '../platform/club-stats.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { hashAgentPin, parseAgentPin } from './agent-pin';

const clubSelect = {
  id: true,
  name: true,
  address: true,
  timezone: true,
  commissionBps: true,
  agentPinHash: true,
  pcBackground: true,
  pcTheme: true,
  pcThemeOptions: true,
  bookingDepositMinutes: true,
  cashbackBps: true,
  birthdayBonus: true,
  status: true,
  trialEndsAt: true,
  glavniyLinkedAt: true,
  require2fa: true,
  cashRounding: true,
  discountTiers: true,
  pcSecurity: true,
  createdAt: true,
} as const;

/** Klub vaqt mintaqasidagi bugungi kun (YYYY-MM-DD). */
function todayIn(timeZone: string, now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(now);
}

@ApiTags('clubs')
@Controller('clubs')
export class ClubsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly clock: ClockService,
    private readonly stats: ClubStatsService,
  ) {}

  /** PIN hash'i javobga chiqmaydi — faqat o'rnatilganmi; holat sinov muddati bilan hisoblanadi. */
  private toClubDto<
    T extends {
      agentPinHash: string | null;
      status: ClubStatus;
      trialEndsAt: Date | null;
      pcSecurity: unknown;
    },
  >({ agentPinHash, pcSecurity, ...rest }: T) {
    return {
      ...rest,
      pcSecurity: parsePcSecurity(pcSecurity),
      hasAgentPin: agentPinHash !== null,
      accessState: clubAccessState(rest, this.clock.now()),
    };
  }

  /** Xodim ishlaydigan klublar va undagi roli. */
  @Get()
  @AdminAuth()
  async mine(@CurrentAdmin() admin: AdminPrincipal) {
    const staff = await this.prisma.staff.findMany({
      where: { userId: admin.userId },
      select: {
        role: true,
        club: { select: clubSelect },
        user: { select: { totpEnabledAt: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    return staff.map((s) => ({
      ...this.toClubDto(s.club),
      role: s.role,
      // Panel shu klubda 2FA sozlash ekranini ko'rsatadi
      twoFactorSetupRequired:
        s.club.require2fa && s.role !== 'CASHIER' && s.user.totpEnabledAt === null,
    }));
  }

  /**
   * Filiallar dashboard'i: egasi/administrator bo'lgan barcha klublar bo'yicha bugungi
   * ko'rsatkichlar (har klub o'z vaqt mintaqasida).
   */
  @Get('overview')
  @AdminAuth()
  async overview(@CurrentAdmin() admin: AdminPrincipal) {
    const staff = await this.prisma.staff.findMany({
      where: { userId: admin.userId, role: { in: MANAGERS } },
      select: {
        role: true,
        club: {
          select: {
            id: true,
            name: true,
            address: true,
            timezone: true,
            status: true,
            trialEndsAt: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    const now = this.clock.now();
    return Promise.all(
      staff.map(async ({ role, club }) => {
        const since = zonedDayStart(todayIn(club.timezone, now), club.timezone);
        const stats = (await this.stats.forClubs([club.id], since)).get(club.id)!;
        return {
          ...club,
          role,
          accessState: clubAccessState(club, now),
          today: statsDto(stats),
        };
      }),
    );
  }

  /**
   * Egasi yangi filial qo'shadi. Holat egasining boshqa klublaridan olinadi: birortasi ACTIVE
   * bo'lsa — ACTIVE, aks holda TRIAL eng erta tugaydigan sinov muddati bilan (yangi filial
   * sinov muddatini uzaytirmaydi). Hammasi bloklangan bo'lsa — rad etiladi.
   */
  @Post()
  @AdminAuth()
  @ApiZodBody(createBranchSchema)
  async createBranch(
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(createBranchSchema)) body: CreateBranchInput,
  ) {
    const owned = await this.prisma.staff.findMany({
      where: { userId: admin.userId, role: StaffRole.OWNER },
      select: { club: { select: { status: true, trialEndsAt: true } } },
    });
    if (owned.length === 0) throw new ForbiddenException("Filialni faqat klub egasi qo'sha oladi");
    const now = this.clock.now();
    const states = owned.map((o) => ({ ...o.club, state: clubAccessState(o.club, now) }));
    let status: ClubStatus;
    let trialEndsAt: Date | null = null;
    if (states.some((s) => s.state === 'ACTIVE')) {
      status = ClubStatus.ACTIVE;
    } else {
      const trials = states.filter((s) => s.state === 'TRIAL');
      if (trials.length === 0) {
        throw new ForbiddenException("Klublaringiz bloklangan — filial qo'shib bo'lmaydi");
      }
      status = ClubStatus.TRIAL;
      const ends = trials.map((t) => t.trialEndsAt?.getTime() ?? Infinity);
      const min = Math.min(...ends);
      trialEndsAt = Number.isFinite(min) ? new Date(min) : null;
    }
    const club = await this.prisma.$transaction(async (tx) => {
      const c = await tx.club.create({
        data: {
          name: body.name,
          address: body.address || null,
          ownerId: admin.userId,
          status,
          trialEndsAt,
        },
        select: clubSelect,
      });
      await tx.staff.create({
        data: { clubId: c.id, userId: admin.userId, role: StaffRole.OWNER },
      });
      return c;
    });
    return { ...this.toClubDto(club), role: StaffRole.OWNER };
  }

  @Get(':clubId')
  @AdminAuth(...ANY_STAFF)
  async get(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.toClubDto(
      await this.prisma.club.findUniqueOrThrow({ where: { id: clubId }, select: clubSelect }),
    );
  }

  /**
   * Komissiya (commissionBps) bu yerda o'zgarmaydi — u ClubPass bilan shartnoma bo'yicha.
   * `agentPin`, `pcBackground` yoki `pcTheme` o'zgarsa, ulangan agentlarga darhol `agent.config` yuboriladi.
   */
  @Patch(':clubId')
  @AdminAuth('OWNER')
  @ApiZodBody(updateClubSchema)
  async update(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(updateClubSchema)) body: UpdateClubInput,
  ) {
    // Egasi o'zini qulflab qo'ymasligi uchun: 2FA'ni majburiy qilishdan oldin o'zida yoqilgan bo'lsin
    if (body.require2fa) {
      const me = await this.prisma.user.findUniqueOrThrow({
        where: { id: admin.userId },
        select: { totpEnabledAt: true },
      });
      if (!me.totpEnabledAt) {
        throw new BadRequestException("Avval o'zingiz uchun 2FA'ni yoqing");
      }
    }
    // Admin akkauntini qulflash faqat PIN bilan (aks holda texnik rejimga kirib bo'lmaydi)
    if (body.pcSecurity?.lockAdminAccounts) {
      const pinSet =
        body.agentPin !== undefined
          ? body.agentPin !== null
          : (
              await this.prisma.club.findUniqueOrThrow({
                where: { id: clubId },
                select: { agentPinHash: true },
              })
            ).agentPinHash !== null;
      if (!pinSet) {
        throw new BadRequestException(
          "Administrator akkauntini cheklashdan oldin texnik rejim PIN'ini o'rnating",
        );
      }
    }
    const { agentPin, discountTiers, pcThemeOptions, ...rest } = body;
    const data = {
      ...rest,
      ...(pcThemeOptions !== undefined && {
        pcThemeOptions: pcThemeOptions ?? Prisma.DbNull,
      }),
      ...(discountTiers !== undefined && {
        // Soat bo'yicha tartiblangan; bo'sh ro'yxat — o'chiq
        discountTiers: [...discountTiers].sort((a, b) => a.hours - b.hours),
      }),
      ...(agentPin !== undefined && { agentPinHash: agentPin ? hashAgentPin(agentPin) : null }),
    };
    // Yuklangan fon (asset:<id>) faqat shu klubniki bo'lishi mumkin
    const assetId = backgroundAssetId(body.pcBackground);
    if (assetId) {
      const own = await this.prisma.clubAsset.count({ where: { id: assetId, clubId } });
      if (!own) throw new BadRequestException('Fon fayli topilmadi');
    }
    const club = await this.prisma.club.update({ where: { id: clubId }, data, select: clubSelect });
    if (body.require2fa !== undefined) this.realtime.disconnectClubAdmins(clubId);
    // Boshqa fonga o'tilsa — keraksiz yuklangan fayllar o'chiriladi
    if (body.pcBackground !== undefined) {
      await this.prisma.clubAsset.deleteMany({
        // faqat fonlar — o'yin va menyu rasmlari saqlanadi
        where: { clubId, kind: 'BACKGROUND', ...(assetId && { id: { not: assetId } }) },
      });
    }
    if (
      agentPin !== undefined ||
      body.pcBackground !== undefined ||
      body.pcTheme !== undefined ||
      body.pcThemeOptions !== undefined ||
      body.pcSecurity !== undefined
    ) {
      this.realtime.toClubAgents(clubId, ServerToAgentEvent.Config, {
        adminPin: parseAgentPin(club.agentPinHash),
        background: club.pcBackground,
        theme: club.pcTheme,
        themeOptions: club.pcThemeOptions,
        ...(body.pcSecurity !== undefined && { pcSecurity: parsePcSecurity(club.pcSecurity) }),
      });
    }
    return this.toClubDto(club);
  }
}
