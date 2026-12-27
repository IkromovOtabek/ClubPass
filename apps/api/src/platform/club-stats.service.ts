import { Injectable } from '@nestjs/common';
import { LedgerAccount, LedgerType, OrderStatus, PcStatus, SessionStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';

export interface ClubStats {
  pcs: { total: number; online: number; inUse: number };
  activeSessions: number;
  /** tiyin: sessiyalar + bar (to'langan buyurtmalar) */
  revenue: bigint;
  sessions: number;
}

const empty = (): ClubStats => ({
  pcs: { total: 0, online: 0, inUse: 0 },
  activeSessions: 0,
  revenue: 0n,
  sessions: 0,
});

/**
 * Bir nechta klub bo'yicha qisqa ko'rsatkichlar (filiallar dashboard'i va super admin uchun).
 * Daromad hisobotlardagi qoida bilan bir xil: sessiyalar + bekor qilinmagan, to'langan buyurtmalar.
 */
@Injectable()
export class ClubStatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  async forClubs(clubIds: string[], since: Date): Promise<Map<string, ClubStats>> {
    const result = new Map(clubIds.map((id) => [id, empty()]));
    if (clubIds.length === 0) return result;
    const inClubs = { clubId: { in: clubIds } };
    const [pcs, active, sessions, orders] = await Promise.all([
      this.prisma.pc.findMany({
        where: { ...inClubs, archivedAt: null },
        select: { id: true, clubId: true, status: true },
      }),
      this.prisma.session.groupBy({
        by: ['clubId'],
        where: { ...inClubs, status: SessionStatus.ACTIVE },
        _count: { _all: true },
      }),
      this.prisma.session.groupBy({
        by: ['clubId'],
        where: { ...inClubs, startedAt: { gte: since } },
        _sum: { totalCharged: true },
        _count: { _all: true },
      }),
      this.prisma.order.groupBy({
        by: ['clubId'],
        where: {
          ...inClubs,
          createdAt: { gte: since },
          status: { not: OrderStatus.CANCELLED },
          OR: [{ payMethod: 'WALLET' }, { paidAt: { not: null } }],
        },
        _sum: { total: true },
      }),
    ]);
    for (const pc of pcs) {
      const s = result.get(pc.clubId)!;
      s.pcs.total++;
      if (this.realtime.isAgentOnline(pc.id)) s.pcs.online++;
      if (pc.status === PcStatus.IN_USE) s.pcs.inUse++;
    }
    for (const a of active) result.get(a.clubId)!.activeSessions = a._count._all;
    for (const r of sessions) {
      const s = result.get(r.clubId)!;
      s.revenue += r._sum.totalCharged ?? 0n;
      s.sessions = r._count._all;
    }
    for (const r of orders) result.get(r.clubId)!.revenue += r._sum.total ?? 0n;
    return result;
  }

  async settlementForClubs(clubIds: string[], from: Date, to: Date) {
    const where = {
      clubId: { in: clubIds },
      type: LedgerType.SESSION_CHARGE,
      account: LedgerAccount.MAIN,
      amount: { lt: 0n },
      createdAt: { gte: from, lt: to },
    };
    const [recorded, historical] = await Promise.all([
      this.prisma.ledgerEntry.groupBy({
        by: ['clubId'], where: { ...where, commissionTiyin: { not: null } },
        _sum: { amount: true, commissionTiyin: true },
      }),
      this.prisma.ledgerEntry.groupBy({
        by: ['clubId'], where: { ...where, commissionTiyin: null },
        _sum: { amount: true },
      }),
    ]);
    const result = new Map(clubIds.map((id) => [
      id, { gross: 0n, commission: 0n, payable: 0n, historicalGross: 0n },
    ]));
    for (const row of recorded) {
      const value = result.get(row.clubId!)!;
      value.gross = -(row._sum.amount ?? 0n);
      value.commission = row._sum.commissionTiyin ?? 0n;
      value.payable = value.gross - value.commission;
    }
    for (const row of historical) {
      result.get(row.clubId!)!.historicalGross = -(row._sum.amount ?? 0n);
    }
    return result;
  }
}

/** JSON uchun: pul — tiyin satr. */
export function statsDto(s: ClubStats) {
  return { ...s, revenue: s.revenue.toString() };
}
