import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ClubStatus, Prisma } from '@prisma/client';
import {
  clubAccessState,
  platformClubsQuerySchema,
  updatePlatformClubSchema,
  type PlatformClubsQuery,
  type UpdatePlatformClubInput,
} from '@clubpass/shared';
import { SuperAdminAuth } from '../auth/decorators';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { ClubStatsService, statsDto } from './club-stats.service';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Ko'rsatkichlar oynasi: oxirgi 30 kun */
const WINDOW_DAYS = 30;

const platformClubSelect = {
  id: true,
  name: true,
  address: true,
  status: true,
  trialEndsAt: true,
  contactPhone: true,
  platformNote: true,
  commissionBps: true,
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
    const stats = await this.stats.forClubs(
      clubs.map((c) => c.id),
      since,
    );
    return clubs
      .map((c) => {
        const s = stats.get(c.id)!;
        return {
          ...c,
          accessState: clubAccessState(c, now),
          stats: statsDto(s),
          commission: ((s.revenue * BigInt(c.commissionBps)) / 10_000n).toString(),
        };
      })
      .filter((c) => !query.status || c.accessState === query.status);
  }

  /** Umumiy ko'rsatkichlar (oxirgi 30 kun). */
  @Get('stats')
  async summary() {
    const now = this.clock.now();
    const clubs = await this.prisma.club.findMany({
      select: { id: true, status: true, trialEndsAt: true, commissionBps: true },
    });
    const stats = await this.stats.forClubs(
      clubs.map((c) => c.id),
      new Date(now.getTime() - WINDOW_DAYS * DAY_MS),
    );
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
      commission += (s.revenue * BigInt(c.commissionBps)) / 10_000n;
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
    return { ...club, accessState: clubAccessState(club, this.clock.now()) };
  }
}
