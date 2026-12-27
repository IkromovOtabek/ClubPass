import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClubStatus, Prisma } from '@prisma/client';
import {
  clubAccessState,
  isAgentOutdated,
  isClubUsable,
  pcIssues,
  type AgentHealthPayload,
  type PlatformAttention,
  type PlatformAuditQuery,
  type PlatformPaymentsQuery,
  type PlatformPcsQuery,
  type PlatformStaffSecurityInput,
} from '@clubpass/shared';
import { agentRelease } from '../app-links/agent-file';
import { AuditService } from '../audit/audit.service';
import { AgentUpdateService } from '../programs/agent-update.service';
import { LoginLockService } from '../auth/login-lock.service';
import { hashPassword } from '../auth/password';
import { zonedDayStart } from '../common/zoned-date';
import type { Env } from '../config/env';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { ClubStatsService, statsDto } from './club-stats.service';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Platforma kunlari shu mintaqada (klublar O'zbekistonda) */
const PLATFORM_TZ = 'Asia/Tashkent';
const TRIAL_SOON_DAYS = 7;
const PCS_LIMIT = 500;

function ymdIn(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

type DayRow = { d: string; v: bigint | null };

/**
 * Super admin ko'rinishlari: dashboard, klub kartasi, moliya, kompyuterlar, audit
 * va xodim hisobi bo'yicha xavfsizlik amallari.
 */
@Injectable()
export class PlatformInsightsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stats: ClubStatsService,
    private readonly clock: ClockService,
    private readonly realtime: RealtimeService,
    private readonly lock: LoginLockService,
    private readonly config: ConfigService<Env, true>,
    private readonly agentUpdates: AgentUpdateService,
    private readonly auditLog: AuditService,
  ) {}

  private latestAgent() {
    return agentRelease({
      AGENT_DOWNLOAD_URL: this.config.get('AGENT_DOWNLOAD_URL', { infer: true }),
      AGENT_DOWNLOAD_FILE: this.config.get('AGENT_DOWNLOAD_FILE', { infer: true }),
    }).catch(() => null);
  }

  // --- Dashboard ---

  async dashboard(days: number) {
    const now = this.clock.now();
    const today = ymdIn(now, PLATFORM_TZ);
    const firstDay = addDays(today, -(days - 1));
    const since = zonedDayStart(firstDay, PLATFORM_TZ);
    const local = (col: string) =>
      Prisma.raw(
        `to_char(("${col}" AT TIME ZONE 'UTC') AT TIME ZONE '${PLATFORM_TZ}', 'YYYY-MM-DD')`,
      );

    const [sessions, orders, commission, newClubs, clubs] = await Promise.all([
      this.prisma.$queryRaw<DayRow[]>`
        SELECT ${local('startedAt')} AS d, SUM("totalCharged")::bigint AS v
        FROM "Session" WHERE "startedAt" >= ${since} GROUP BY 1`,
      this.prisma.$queryRaw<DayRow[]>`
        SELECT ${local('createdAt')} AS d, SUM("total")::bigint AS v
        FROM "Order"
        WHERE "createdAt" >= ${since} AND "status" <> 'CANCELLED'
          AND ("payMethod" = 'WALLET' OR "paidAt" IS NOT NULL)
        GROUP BY 1`,
      this.prisma.$queryRaw<DayRow[]>`
        SELECT ${local('createdAt')} AS d, SUM("commissionTiyin")::bigint AS v
        FROM "LedgerEntry"
        WHERE "createdAt" >= ${since} AND "type" = 'SESSION_CHARGE' AND "account" = 'MAIN'
          AND "amount" < 0 AND "commissionTiyin" IS NOT NULL
        GROUP BY 1`,
      this.prisma.$queryRaw<DayRow[]>`
        SELECT ${local('createdAt')} AS d, COUNT(*)::bigint AS v
        FROM "Club" WHERE "createdAt" >= ${since} GROUP BY 1`,
      this.prisma.club.findMany({
        select: {
          id: true,
          name: true,
          status: true,
          trialEndsAt: true,
          createdAt: true,
          contactPhone: true,
          owner: { select: { login: true, firstName: true } },
        },
      }),
    ]);

    const toMap = (rows: DayRow[]) => new Map(rows.map((r) => [r.d, r.v ?? 0n]));
    const s = toMap(sessions);
    const o = toMap(orders);
    const c = toMap(commission);
    const n = toMap(newClubs);
    const daily = Array.from({ length: days }, (_, i) => {
      const d = addDays(firstDay, i);
      return {
        date: d,
        revenue: ((s.get(d) ?? 0n) + (o.get(d) ?? 0n)).toString(),
        commission: (c.get(d) ?? 0n).toString(),
        newClubs: Number(n.get(d) ?? 0n),
      };
    });

    const ids = clubs.map((x) => x.id);
    const [month, week] = await Promise.all([
      this.stats.forClubs(ids, new Date(now.getTime() - 30 * DAY_MS)),
      this.stats.forClubs(ids, new Date(now.getTime() - 7 * DAY_MS)),
    ]);

    const soon = now.getTime() + TRIAL_SOON_DAYS * DAY_MS;
    const trialsEnding = clubs
      .filter(
        (x) =>
          x.status === ClubStatus.TRIAL &&
          x.trialEndsAt &&
          x.trialEndsAt.getTime() > now.getTime() &&
          x.trialEndsAt.getTime() <= soon,
      )
      .sort((a, b) => a.trialEndsAt!.getTime() - b.trialEndsAt!.getTime())
      .map((x) => ({
        id: x.id,
        name: x.name,
        trialEndsAt: x.trialEndsAt,
        contactPhone: x.contactPhone,
        owner: x.owner,
      }));

    const attention: { id: string; name: string; reasons: PlatformAttention[] }[] = [];
    for (const x of clubs) {
      const state = clubAccessState(x, now);
      const reasons: PlatformAttention[] = [];
      if (state === 'TRIAL_EXPIRED') reasons.push('TRIAL_EXPIRED');
      else if (isClubUsable(state)) {
        const st = week.get(x.id)!;
        const oldEnough = now.getTime() - x.createdAt.getTime() > 3 * DAY_MS;
        if (st.pcs.total === 0 && oldEnough) reasons.push('NO_PCS');
        if (st.pcs.total > 0 && st.pcs.online === 0) reasons.push('ALL_OFFLINE');
        if (st.pcs.total > 0 && st.sessions === 0 && oldEnough) reasons.push('NO_SESSIONS');
      }
      if (reasons.length) attention.push({ id: x.id, name: x.name, reasons });
    }

    const topClubs = clubs
      .map((x) => ({ id: x.id, name: x.name, ...statsDto(month.get(x.id)!) }))
      .sort((a, b) => Number(BigInt(b.revenue) - BigInt(a.revenue)))
      .slice(0, 5);

    return { days, timeZone: PLATFORM_TZ, daily, trialsEnding, attention, topClubs };
  }

  // --- Klub kartasi ---

  async clubDetail(clubId: string) {
    const now = this.clock.now();
    const club = await this.prisma.club.findUnique({
      where: { id: clubId },
      select: {
        id: true,
        name: true,
        address: true,
        timezone: true,
        status: true,
        trialEndsAt: true,
        contactPhone: true,
        platformNote: true,
        commissionBps: true,
        walletFundingBalance: true,
        require2fa: true,
        createdAt: true,
        ownerId: true,
        _count: { select: { zones: true, customers: true } },
      },
    });
    if (!club) throw new NotFoundException('Klub topilmadi');
    const since = new Date(now.getTime() - 30 * DAY_MS);
    const [staff, branches, pcs, lastSession, platformActions, stats, settlement, latest] =
      await Promise.all([
        this.prisma.staff.findMany({
          where: { clubId },
          select: {
            role: true,
            createdAt: true,
            user: {
              select: {
                id: true,
                login: true,
                firstName: true,
                isSuperAdmin: true,
                totpEnabledAt: true,
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        }),
        this.prisma.club.findMany({
          where: { ownerId: club.ownerId, id: { not: clubId } },
          select: { id: true, name: true, status: true, trialEndsAt: true },
          orderBy: { createdAt: 'asc' },
        }),
        this.prisma.pc.findMany({
          where: { clubId, archivedAt: null },
          select: { id: true, status: true, agentVersion: true, health: true },
        }),
        this.prisma.session.findFirst({
          where: { clubId },
          orderBy: { startedAt: 'desc' },
          select: { startedAt: true },
        }),
        this.prisma.auditLog.findMany({
          where: { clubId, action: { startsWith: 'platform.' } },
          orderBy: { seq: 'desc' },
          take: 10,
          select: {
            seq: true,
            action: true,
            reason: true,
            createdAt: true,
            actor: { select: { login: true, firstName: true } },
          },
        }),
        this.stats.forClubs([clubId], since),
        this.stats.settlementForClubs([clubId], since, now),
        this.latestAgent(),
      ]);

    const versions = new Map<string, number>();
    let online = 0;
    let outdated = 0;
    let withIssues = 0;
    for (const pc of pcs) {
      const isOnline = this.realtime.isAgentOnline(pc.id);
      if (isOnline) online++;
      if (latest && isAgentOutdated(pc.agentVersion, latest.version)) outdated++;
      if (isOnline && pcIssues(pc.health as AgentHealthPayload | null).length) withIssues++;
      const v = pc.agentVersion ?? '—';
      versions.set(v, (versions.get(v) ?? 0) + 1);
    }

    const staffView = await Promise.all(
      staff.map(async (s) => ({
        userId: s.user.id,
        login: s.user.login,
        firstName: s.user.firstName,
        role: s.role,
        isSuperAdmin: s.user.isSuperAdmin,
        twoFactorEnabled: s.user.totpEnabledAt !== null,
        locked: s.user.login ? await this.lock.isLocked('login:' + s.user.login) : false,
        since: s.createdAt,
      })),
    );
    const st = settlement.get(clubId)!;
    const { _count, ownerId: _ownerId, ...rest } = club;
    return {
      ...rest,
      walletFundingBalance: club.walletFundingBalance.toString(),
      accessState: clubAccessState(club, now),
      zones: _count.zones,
      customers: _count.customers,
      lastSessionAt: lastSession?.startedAt ?? null,
      staff: staffView,
      branches: branches.map((b) => ({
        id: b.id,
        name: b.name,
        accessState: clubAccessState(b, now),
      })),
      pcs: {
        ...statsDto(stats.get(clubId)!).pcs,
        online,
        outdated,
        withIssues,
        latestVersion: latest?.version ?? null,
        versions: [...versions].map(([version, count]) => ({ version, count })),
      },
      stats: statsDto(stats.get(clubId)!),
      settlement: {
        gross: st.gross.toString(),
        commission: st.commission.toString(),
        payable: st.payable.toString(),
      },
      platformActions: platformActions.map((a) => ({ ...a, seq: a.seq.toString() })),
    };
  }

  // --- Xodim hisobi xavfsizligi ---

  async staffSecurity(clubId: string, userId: string, body: PlatformStaffSecurityInput) {
    const staff = await this.prisma.staff.findFirst({
      where: { clubId, userId },
      select: { user: { select: { id: true, login: true, isSuperAdmin: true } } },
    });
    if (!staff) throw new NotFoundException('Xodim topilmadi');
    const user = staff.user;
    if (user.isSuperAdmin) {
      throw new ForbiddenException("Super admin hisobini bu yerdan boshqarib bo'lmaydi");
    }
    const bumpVersion = { adminAuthVersion: { increment: 1 } };
    switch (body.action) {
      case 'resetPassword':
        await this.prisma.user.update({
          where: { id: user.id },
          data: { passwordHash: await hashPassword(body.password), ...bumpVersion },
        });
        break;
      case 'disable2fa':
        await this.prisma.user.update({
          where: { id: user.id },
          data: {
            totpSecret: null,
            totpPendingSecret: null,
            totpEnabledAt: null,
            totpLastStep: null,
            ...bumpVersion,
          },
        });
        break;
      case 'logout':
        await this.prisma.user.update({ where: { id: user.id }, data: bumpVersion });
        break;
      case 'unlock':
        break;
    }
    if (body.action !== 'unlock') this.realtime.disconnectAdminUser(user.id);
    if (body.action === 'resetPassword' || body.action === 'unlock') {
      if (user.login) await this.lock.reset('login:' + user.login);
      await this.lock.reset('pin:' + user.id);
    }
    return { ok: true, action: body.action };
  }

  // --- Moliya ---

  async finance(from: Date, to: Date) {
    const now = this.clock.now();
    const clubs = await this.prisma.club.findMany({
      select: {
        id: true,
        name: true,
        status: true,
        trialEndsAt: true,
        commissionBps: true,
        walletFundingBalance: true,
      },
    });
    const ids = clubs.map((c) => c.id);
    const [settlements, payments] = await Promise.all([
      this.stats.settlementForClubs(ids, from, to),
      this.prisma.payment.groupBy({
        by: ['provider'],
        where: { status: 'COMPLETED', createdAt: { gte: from, lt: to } },
        _sum: { amount: true },
        _count: { _all: true },
      }),
    ]);
    const totals = { gross: 0n, commission: 0n, payable: 0n, historicalGross: 0n };
    const rows = clubs
      .map((c) => {
        const s = settlements.get(c.id)!;
        totals.gross += s.gross;
        totals.commission += s.commission;
        totals.payable += s.payable;
        totals.historicalGross += s.historicalGross;
        return {
          id: c.id,
          name: c.name,
          accessState: clubAccessState(c, now),
          commissionBps: c.commissionBps,
          walletFundingBalance: c.walletFundingBalance.toString(),
          gross: s.gross,
          commission: s.commission.toString(),
          payable: s.payable.toString(),
          historicalGross: s.historicalGross.toString(),
        };
      })
      .sort((a, b) => Number(b.gross - a.gross))
      .map((r) => ({ ...r, gross: r.gross.toString() }));
    return {
      from,
      to,
      totals: {
        gross: totals.gross.toString(),
        commission: totals.commission.toString(),
        payable: totals.payable.toString(),
        historicalGross: totals.historicalGross.toString(),
      },
      payments: payments.map((p) => ({
        provider: p.provider,
        count: p._count._all,
        amount: (p._sum.amount ?? 0n).toString(),
      })),
      clubs: rows,
    };
  }

  async payments(q: PlatformPaymentsQuery) {
    const rows = await this.prisma.payment.findMany({
      where: {
        ...(q.status && { status: q.status }),
        ...(q.provider && { provider: q.provider }),
        ...(q.clubId && { clubId: q.clubId }),
        ...(q.cursor && { seq: { lt: q.cursor } }),
      },
      orderBy: { seq: 'desc' },
      take: q.limit + 1,
      select: {
        id: true,
        seq: true,
        provider: true,
        amount: true,
        status: true,
        externalId: true,
        createdAt: true,
        performedAt: true,
        cancelledAt: true,
        user: { select: { id: true, firstName: true, phone: true, telegramId: true } },
        club: { select: { id: true, name: true } },
      },
    });
    const page = rows.slice(0, q.limit);
    return {
      items: page.map((p) => ({
        ...p,
        amount: p.amount.toString(),
        user: { ...p.user, telegramId: p.user.telegramId?.toString() ?? null },
      })),
      nextCursor: rows.length > q.limit ? page[page.length - 1]!.seq : null,
    };
  }

  // --- Kompyuterlar ---

  async pcs(q: PlatformPcsQuery) {
    const [pcs, latest] = await Promise.all([
      this.prisma.pc.findMany({
        where: { archivedAt: null, ...(q.clubId && { clubId: q.clubId }) },
        select: {
          id: true,
          number: true,
          status: true,
          hostname: true,
          localIp: true,
          publicIp: true,
          agentVersion: true,
          lastSeenAt: true,
          health: true,
          healthAt: true,
          hardware: true,
          club: { select: { id: true, name: true } },
        },
        orderBy: [{ clubId: 'asc' }, { number: 'asc' }],
      }),
      this.latestAgent(),
    ]);
    const versions = new Map<string, number>();
    const summary = { total: 0, online: 0, outdated: 0, withIssues: 0 };
    const needle = q.q?.toLowerCase();
    const items = [];
    for (const pc of pcs) {
      const online = this.realtime.isAgentOnline(pc.id);
      const outdated = !!latest && isAgentOutdated(pc.agentVersion, latest.version);
      const issues = online ? pcIssues(pc.health as AgentHealthPayload | null) : [];
      summary.total++;
      if (online) summary.online++;
      if (outdated) summary.outdated++;
      if (issues.length) summary.withIssues++;
      const v = pc.agentVersion ?? '—';
      versions.set(v, (versions.get(v) ?? 0) + 1);

      if (q.filter === 'offline' && online) continue;
      if (q.filter === 'outdated' && !outdated) continue;
      if (q.filter === 'issues' && !issues.length) continue;
      if (
        needle &&
        ![
          pc.hostname,
          pc.localIp,
          pc.publicIp,
          pc.agentVersion,
          pc.club.name,
          String(pc.number),
        ].some((x) => x?.toLowerCase().includes(needle))
      ) {
        continue;
      }
      if (items.length < PCS_LIMIT) {
        const { health: _h, ...rest } = pc;
        items.push({ ...rest, online, outdated, issues });
      }
    }
    const updates = await this.agentUpdates.statuses(items.map((p) => p.id));
    return {
      latestVersion: latest?.version ?? null,
      summary,
      versions: [...versions]
        .map(([version, count]) => ({ version, count }))
        .sort((a, b) => b.count - a.count),
      pcs: items.map((p) => ({ ...p, update: updates.get(p.id) ?? null })),
      limit: PCS_LIMIT,
    };
  }

  // --- Agentlarni yangilash ---

  /**
   * Bir tugma: barcha (yoki tanlangan) faol/sinovdagi klublarda eskirgan agentlarga yangilash.
   * Onlayn PC'larga darhol, oflaynlarga — ulanganda (klub `start()` qoidasi bilan bir xil).
   */
  async agentUpdateAll(actorId: string, clubIds?: string[]) {
    const now = this.clock.now();
    const latest = await this.latestAgent();
    if (!latest) {
      throw new ServiceUnavailableException({
        code: 'AGENT_UPDATE_UNAVAILABLE',
        message: "Serverda agent arxivi (versiya fayli bilan) yo'q",
      });
    }
    const clubs = await this.prisma.club.findMany({
      where: clubIds ? { id: { in: clubIds } } : {},
      select: {
        id: true,
        status: true,
        trialEndsAt: true,
        pcs: { where: { agentKeyHash: { not: null } }, select: { agentVersion: true } },
      },
    });
    let sent = 0;
    let queued = 0;
    let touched = 0;
    for (const c of clubs) {
      if (!isClubUsable(clubAccessState(c, now))) continue;
      if (!c.pcs.some((p) => isAgentOutdated(p.agentVersion, latest.version))) continue;
      const r = await this.agentUpdates.start(c.id);
      sent += r.sent;
      queued += r.queued;
      touched++;
      await this.auditLog.record({
        clubId: c.id,
        actorId,
        action: 'platform.agentUpdate',
        targetType: 'club',
        targetId: c.id,
        data: { version: latest.version, sent: r.sent, queued: r.queued },
      });
    }
    return { version: latest.version, clubs: touched, sent, queued };
  }

  // --- Audit ---

  async audit(q: PlatformAuditQuery) {
    const rows = await this.prisma.auditLog.findMany({
      where: {
        ...(q.clubId && { clubId: q.clubId }),
        ...(q.action && { action: { startsWith: q.action } }),
        ...(q.suspicious !== undefined && { suspicious: q.suspicious }),
        ...(q.cursor && { seq: { lt: BigInt(q.cursor) } }),
      },
      orderBy: { seq: 'desc' },
      take: q.limit + 1,
      select: {
        seq: true,
        action: true,
        targetType: true,
        targetId: true,
        data: true,
        reason: true,
        ip: true,
        suspicious: true,
        createdAt: true,
        club: { select: { id: true, name: true } },
        actor: { select: { id: true, login: true, firstName: true, isSuperAdmin: true } },
      },
    });
    const page = rows.slice(0, q.limit);
    return {
      items: page.map((r) => ({ ...r, seq: r.seq.toString() })),
      nextCursor: rows.length > q.limit ? page[page.length - 1]!.seq.toString() : null,
    };
  }
}
