import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AdminSessionsQuery } from '@clubpass/shared';
import { zonedRange } from '../common/zoned-date';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';

interface DayRow {
  date: string;
  walletSessions: bigint;
  cashSessions: bigint;
  walletOrders: bigint;
  cashOrders: bigint;
  cashTopups: bigint;
  sessionCount: number;
}

const ZERO_DAY = (date: string): DayRow => ({
  date,
  walletSessions: 0n,
  cashSessions: 0n,
  walletOrders: 0n,
  cashOrders: 0n,
  cashTopups: 0n,
  sessionCount: 0,
});

/** Foiz (0–100, 1 xona aniqlikda). Pul emas — oddiy son. */
function percent(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;
}

/**
 * Admin hisobotlari va sessiyalar ro'yxati. Kunlar klub vaqt mintaqasida hisoblanadi.
 * Daromad = sessiyalar (hamyon + naqd) + bar (hamyon + to'langan naqd). Naqd to'ldirishlar
 * daromad emas (mijoz hamyoniga o'tadi), lekin kassaga tushgan naqd sifatida alohida ko'rsatiladi.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  private async timezone(clubId: string): Promise<string> {
    const club = await this.prisma.club.findUniqueOrThrow({
      where: { id: clubId },
      select: { timezone: true },
    });
    return club.timezone;
  }

  async sessions(clubId: string, q: AdminSessionsQuery) {
    const where: Prisma.SessionWhereInput = { clubId };
    if (q.status) where.status = q.status;
    if (q.payMode) where.payMode = q.payMode;
    if (q.from || q.to) {
      const tz = await this.timezone(clubId);
      const r = zonedRange(q.from ?? '2000-01-01', q.to ?? '2999-12-31', tz);
      where.startedAt = r;
    }
    const rows = await this.prisma.session.findMany({
      where,
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: q.limit,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      select: {
        id: true,
        status: true,
        payMode: true,
        startedAt: true,
        endedAt: true,
        endReason: true,
        chargedMinutes: true,
        totalCharged: true,
        pricePerMinute: true,
        prepaidMinutes: true,
        prepaidAmount: true,
        packageName: true,
        pausedAt: true,
        pausedMs: true,
        freeMinutes: true,
        isFree: true,
        penaltyTotal: true,
        pc: { select: { id: true, number: true } },
        tariff: { select: { name: true } },
        user: { select: { id: true, firstName: true, phone: true } },
        openedBy: { select: { login: true } },
        _count: { select: { orders: true } },
      },
    });
    return rows.map(({ _count, openedBy, ...s }) => ({
      ...s,
      openedBy: openedBy?.login ?? null,
      orderCount: _count.orders,
    }));
  }

  async summary(clubId: string, from: string, to: string) {
    const tz = await this.timezone(clubId);
    const { gte, lt } = zonedRange(from, to, tz);
    const now = this.clock.now();

    const [sessions, orders, topups, busy, pcs, top] = await Promise.all([
      this.prisma.$queryRaw<{ d: string; h: number; payMode: string; s: bigint; c: number }[]>`
        SELECT to_char(("startedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS d,
               EXTRACT(HOUR FROM ("startedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz})::int AS h,
               "payMode"::text AS "payMode", SUM("totalCharged")::bigint AS s, COUNT(*)::int AS c
        FROM "Session"
        WHERE "clubId" = ${clubId}::uuid AND "startedAt" >= ${gte} AND "startedAt" < ${lt}
        GROUP BY 1, 2, 3`,
      this.prisma.$queryRaw<{ d: string; h: number; payMethod: string; s: bigint }[]>`
        SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS d,
               EXTRACT(HOUR FROM ("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz})::int AS h,
               "payMethod"::text AS "payMethod", SUM("total")::bigint AS s
        FROM "Order"
        WHERE "clubId" = ${clubId}::uuid AND "createdAt" >= ${gte} AND "createdAt" < ${lt}
          AND "status" <> 'CANCELLED' AND ("payMethod" = 'WALLET' OR "paidAt" IS NOT NULL)
        GROUP BY 1, 2, 3`,
      this.prisma.$queryRaw<{ d: string; s: bigint }[]>`
        SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS d,
               SUM("amount")::bigint AS s
        FROM "Payment"
        WHERE "clubId" = ${clubId}::uuid AND "provider" = 'CASH' AND "status" = 'COMPLETED'
          AND "createdAt" >= ${gte} AND "createdAt" < ${lt}
        GROUP BY 1`,
      // Har bir PC'ning shu oraliqqa tushgan band daqiqalari (ochiq sessiya — hozirgacha)
      this.prisma.$queryRaw<{ pcId: string; minutes: number }[]>`
        SELECT "pcId"::text AS "pcId",
               COALESCE(SUM(EXTRACT(EPOCH FROM (
                 LEAST(COALESCE("endedAt", ${now}), ${lt}) - GREATEST("startedAt", ${gte})
               ))) / 60, 0)::float8 AS minutes
        FROM "Session"
        WHERE "clubId" = ${clubId}::uuid AND "startedAt" < ${lt}
          AND COALESCE("endedAt", ${now}) > ${gte}
        GROUP BY 1`,
      this.prisma.pc.findMany({
        where: { clubId },
        select: { id: true, number: true, archivedAt: true },
        orderBy: [{ number: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.$queryRaw<
        {
          userId: string;
          firstName: string | null;
          phone: string | null;
          sessions: number;
          minutes: number;
          sessionSpent: bigint;
          orderSpent: bigint;
        }[]
      >`
        WITH s AS (
          SELECT "userId", COUNT(*)::int AS sessions, SUM("chargedMinutes")::int AS minutes,
                 SUM("totalCharged")::bigint AS spent
          FROM "Session"
          WHERE "clubId" = ${clubId}::uuid AND "userId" IS NOT NULL
            AND "startedAt" >= ${gte} AND "startedAt" < ${lt}
          GROUP BY 1
        ), o AS (
          SELECT "userId", SUM("total")::bigint AS spent
          FROM "Order"
          WHERE "clubId" = ${clubId}::uuid AND "userId" IS NOT NULL AND "status" <> 'CANCELLED'
            AND ("payMethod" = 'WALLET' OR "paidAt" IS NOT NULL)
            AND "createdAt" >= ${gte} AND "createdAt" < ${lt}
          GROUP BY 1
        )
        SELECT u."id"::text AS "userId", u."firstName", u."phone",
               COALESCE(s.sessions, 0)::int AS sessions, COALESCE(s.minutes, 0)::int AS minutes,
               COALESCE(s.spent, 0)::bigint AS "sessionSpent", COALESCE(o.spent, 0)::bigint AS "orderSpent"
        FROM s FULL OUTER JOIN o ON o."userId" = s."userId"
        JOIN "User" u ON u."id" = COALESCE(s."userId", o."userId")
        ORDER BY COALESCE(s.spent, 0) + COALESCE(o.spent, 0) DESC
        LIMIT 10`,
    ]);

    // Kunlar ro'yxati (bo'sh kunlar ham chiqadi)
    const days = new Map<string, DayRow>();
    for (
      let d = from;
      d <= to;
      d = new Date(Date.parse(d + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10)
    ) {
      days.set(d, ZERO_DAY(d));
    }
    const day = (d: string) => days.get(d) ?? days.set(d, ZERO_DAY(d)).get(d)!;
    for (const r of sessions) {
      const row = day(r.d);
      if (r.payMode === 'CASH') row.cashSessions += r.s;
      else row.walletSessions += r.s;
      row.sessionCount += r.c;
    }
    for (const r of orders) {
      const row = day(r.d);
      if (r.payMethod === 'CASH') row.cashOrders += r.s;
      else row.walletOrders += r.s;
    }
    for (const r of topups) day(r.d).cashTopups += r.s;

    // Soat bo'yicha daromad (klub vaqti, oraliqdagi barcha kunlar yig'indisi): sessiya —
    // boshlangan soatiga, buyurtma — yaratilgan soatiga (kunlik hisob bilan bir xil qoida)
    const hours = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      sessions: 0n,
      orders: 0n,
      revenue: 0n,
    }));
    for (const r of sessions) hours[r.h]!.sessions += r.s;
    for (const r of orders) hours[r.h]!.orders += r.s;
    for (const h of hours) h.revenue = h.sessions + h.orders;

    const dayList = [...days.values()].map((r) => ({
      ...r,
      revenue: r.walletSessions + r.cashSessions + r.walletOrders + r.cashOrders,
    }));
    const totals = dayList.reduce(
      (t, r) => ({
        walletSessions: t.walletSessions + r.walletSessions,
        cashSessions: t.cashSessions + r.cashSessions,
        walletOrders: t.walletOrders + r.walletOrders,
        cashOrders: t.cashOrders + r.cashOrders,
        cashTopups: t.cashTopups + r.cashTopups,
        revenue: t.revenue + r.revenue,
        sessionCount: t.sessionCount + r.sessionCount,
      }),
      {
        walletSessions: 0n,
        cashSessions: 0n,
        walletOrders: 0n,
        cashOrders: 0n,
        cashTopups: 0n,
        revenue: 0n,
        sessionCount: 0,
      },
    );

    // Bandlik: kelajakdagi vaqt hisobga olinmaydi
    const end = Math.min(lt.getTime(), now.getTime());
    const rangeMinutes = Math.max(0, (end - gte.getTime()) / 60_000);
    const busyByPc = new Map(busy.map((b) => [b.pcId, Number(b.minutes)]));
    // Arxivdagi kompyuter faqat shu oraliqda ishlagan bo'lsa ko'rinadi
    const shownPcs = pcs.filter((pc) => !pc.archivedAt || busyByPc.has(pc.id));
    const pcRows = shownPcs.map((pc) => {
      const minutes = Math.round(busyByPc.get(pc.id) ?? 0);
      return {
        pcId: pc.id,
        number: pc.number,
        busyMinutes: minutes,
        percent: percent(minutes, rangeMinutes),
      };
    });
    const busyTotal = pcRows.reduce((s, p) => s + p.busyMinutes, 0);

    return {
      from,
      to,
      timezone: tz,
      days: dayList,
      hours,
      totals,
      occupancy: {
        percent: percent(busyTotal, rangeMinutes * shownPcs.length),
        busyMinutes: busyTotal,
        rangeMinutes: Math.round(rangeMinutes),
        pcCount: shownPcs.length,
        pcs: pcRows,
      },
      topCustomers: top.map((t) => ({ ...t, total: t.sessionSpent + t.orderSpent })),
    };
  }
}
