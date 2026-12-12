import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CashMovementType,
  OrderPayMethod,
  OrderStatus,
  PaymentProvider,
  PaymentStatus,
  Prisma,
  SessionPayMode,
  SessionStatus,
  type CashShift,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';

export interface ShiftSummary {
  shift: CashShift;
  /** Yopilgan naqd sessiyalar summasi */
  cashSessions: bigint;
  cashSessionCount: number;
  /** Hali ochiq naqd sessiyalar (smena yopilishiga to'sqinlik qiladi) */
  activeCashSessions: number;
  /** To'langan naqd buyurtmalar */
  cashOrders: bigint;
  cashOrderCount: number;
  /** Yetkazilgan, lekin hali to'lanmagan naqd buyurtmalar */
  unpaidCashOrders: number;
  /** Kassir orqali naqd balans to'ldirishlar */
  cashTopups: bigint;
  /** Ma'lumot uchun: hamyondan to'langan buyurtmalar (kassaga kirmaydi) */
  walletOrders: bigint;
  /** Kassaga qo'shilgan (razmen) va olingan (inkassatsiya, xarajat) naqd */
  deposits: bigint;
  withdrawals: bigint;
  expectedCash: bigint;
}

/**
 * Kassa smenasi. Smena davomidagi barcha naqd tushumlar (naqd sessiyalar, naqd buyurtmalar,
 * kassir to'ldirishlari) shu smenaga bog'lanadi; yopilganda kutilgan naqd hisoblanadi.
 */
@Injectable()
export class ShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
  ) {}

  current(clubId: string) {
    return this.prisma.cashShift.findFirst({ where: { clubId, closedAt: null } });
  }

  async requireOpen(clubId: string): Promise<CashShift> {
    const shift = await this.current(clubId);
    if (!shift) throw new ConflictException('Kassa smenasi ochilmagan — avval smenani oching');
    return shift;
  }

  /** Smena bo'yicha yozuvni yopish bilan bir tranzaksiya qulfida saqlaydi. */
  async lockOpen(
    tx: Prisma.TransactionClient,
    clubId: string,
    shiftId?: string,
  ): Promise<CashShift> {
    const [shift] = await tx.$queryRaw<CashShift[]>`
      SELECT * FROM "CashShift"
      WHERE "clubId" = ${clubId}::uuid AND "closedAt" IS NULL
      ${shiftId ? Prisma.sql`AND "id" = ${shiftId}::uuid` : Prisma.empty}
      FOR UPDATE`;
    if (!shift) {
      throw new ConflictException(
        shiftId ? 'Smena yopilgan' : 'Kassa smenasi ochilmagan — avval smenani oching',
      );
    }
    return shift;
  }

  async open(clubId: string, staffUserId: string, openingCash: bigint) {
    try {
      return await this.prisma.cashShift.create({
        data: { clubId, openedById: staffUserId, openingCash, openedAt: this.clock.now() },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('Klubda ochiq smena allaqachon bor');
      }
      throw err;
    }
  }

  async summary(
    shift: CashShift,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<ShiftSummary> {
    const [sessions, orders, unpaid, topups, walletOrders, movements] = await Promise.all([
      db.session.groupBy({
        by: ['status'],
        where: {
          shiftId: shift.id,
          payMode: SessionPayMode.CASH,
        },
        _sum: { totalCharged: true },
        _count: { _all: true },
      }),
      db.order.aggregate({
        where: {
          shiftId: shift.id,
          payMethod: OrderPayMethod.CASH,
          paidAt: { not: null },
          status: { not: OrderStatus.CANCELLED },
        },
        _sum: { total: true },
        _count: true,
      }),
      db.order.count({
        where: {
          clubId: shift.clubId,
          payMethod: OrderPayMethod.CASH,
          paidAt: null,
          status: { in: [OrderStatus.NEW, OrderStatus.ACCEPTED, OrderStatus.DELIVERED] },
        },
      }),
      db.payment.aggregate({
        where: {
          shiftId: shift.id,
          provider: PaymentProvider.CASH,
          status: PaymentStatus.COMPLETED,
        },
        _sum: { amount: true },
      }),
      db.order.aggregate({
        where: {
          clubId: shift.clubId,
          payMethod: OrderPayMethod.WALLET,
          status: { not: OrderStatus.CANCELLED },
          createdAt: { gte: shift.openedAt, ...(shift.closedAt && { lte: shift.closedAt }) },
        },
        _sum: { total: true },
      }),
      db.cashMovement.groupBy({
        by: ['type'],
        where: { shiftId: shift.id },
        _sum: { amount: true },
      }),
    ]);
    const moved = (type: CashMovementType) =>
      movements.find((m) => m.type === type)?._sum.amount ?? 0n;
    const deposits = moved(CashMovementType.DEPOSIT);
    const withdrawals = moved(CashMovementType.WITHDRAW);
    const finished = sessions.filter((s) => s.status !== SessionStatus.ACTIVE);
    const cashSessions = finished.reduce((sum, s) => sum + (s._sum.totalCharged ?? 0n), 0n);
    const cashOrders = orders._sum.total ?? 0n;
    const cashTopups = topups._sum.amount ?? 0n;
    return {
      shift,
      cashSessions,
      cashSessionCount: finished.reduce((count, s) => count + s._count._all, 0),
      activeCashSessions: sessions.find((s) => s.status === SessionStatus.ACTIVE)?._count._all ?? 0,
      cashOrders,
      cashOrderCount: orders._count,
      unpaidCashOrders: unpaid,
      cashTopups,
      walletOrders: walletOrders._sum.total ?? 0n,
      deposits,
      withdrawals,
      expectedCash:
        shift.openingCash + cashSessions + cashOrders + cashTopups + deposits - withdrawals,
    };
  }

  /**
   * Smenani yopadi. Ochiq naqd sessiya yoki to'lanmagan naqd buyurtma bo'lsa — yopilmaydi
   * (aks holda ularning puli hech qaysi smenaga tushmay qoladi).
   */
  async close(
    clubId: string,
    shiftId: string,
    staffUserId: string,
    countedCash: bigint,
    note?: string,
  ) {
    await this.get(clubId, shiftId);
    return this.prisma.$transaction(async (tx) => {
      const shift = await this.lockOpen(tx, clubId, shiftId);
      const s = await this.summary(shift, tx);
      if (s.activeCashSessions > 0) {
        throw new ConflictException(
          'Ochiq naqd sessiyalar bor (' + s.activeCashSessions + ') — avval ularni yoping',
        );
      }

      const pendingCodes = await tx.accessCode.count({
        where: {
          shiftId,
          kind: 'CASH',
          usedAt: null,
          cancelledAt: null,
          expiresAt: { gt: this.clock.now() },
        },
      });
      if (pendingCodes > 0) {
        throw new ConflictException(
          'Ishlatilmagan naqd kirish kodlari bor (' + pendingCodes + ') — bekor qiling yoki kuting',
        );
      }
      if (s.unpaidCashOrders > 0) {
        throw new ConflictException(
          "To'lanmagan naqd buyurtmalar bor (" +
            s.unpaidCashOrders +
            ") — to'lang yoki bekor qiling",
        );
      }
      const diff = countedCash - s.expectedCash;
      if (diff !== 0n && (note?.trim().length ?? 0) < 3) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'SHIFT_DIFF_NOTE_REQUIRED',
          message: 'Kassada farq bor — izohda sababini yozing',
        });
      }
      const closed = await tx.cashShift.update({
        where: { id: shiftId },
        data: {
          closedAt: this.clock.now(),
          closedById: staffUserId,
          expectedCash: s.expectedCash,
          countedCash,
          note: note ?? null,
        },
      });
      if (diff !== 0n) {
        await this.audit.record(
          {
            clubId,
            actorId: staffUserId,
            action: 'shifts.cashDifference',
            targetType: 'shift',
            targetId: shiftId,
            data: { expectedCash: s.expectedCash, countedCash, diff },
            reason: note ?? null,
            suspicious: true,
          },
          tx,
        );
      }
      return { ...s, shift: closed };
    });
  }

  /**
   * Kassaga pul qo'shish yoki olish (ochiq smenada). Olishda — joriy kutilgan naqddan ko'p
   * bo'lmasin. Smena qulflanadi: parallel olishlar kassani manfiyga tushirmaydi.
   */
  async move(
    clubId: string,
    staffUserId: string,
    type: CashMovementType,
    amount: bigint,
    reason: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const open = await this.lockOpen(tx, clubId);
      if (type === CashMovementType.WITHDRAW) {
        const s = await this.summary(open, tx);
        if (amount > s.expectedCash) {
          throw new BadRequestException("Kassada buncha naqd yo'q (kutilgan qoldiqdan ko'p)");
        }
      }
      return tx.cashMovement.create({
        data: { clubId, shiftId: open.id, type, amount, reason, staffId: staffUserId },
      });
    });
  }

  movements(shiftId: string) {
    return this.prisma.cashMovement.findMany({
      where: { shiftId },
      orderBy: { createdAt: 'asc' },
      include: { staff: { select: { login: true, firstName: true } } },
    });
  }

  /**
   * Z-hisobot: smena jami (naqd), kassa harakatlari, naqd to'ldirishlar va ma'lumot uchun
   * hamyon tushumlari (smena vaqtida shu klubda yechilgan o'yin va bar summasi).
   */
  async report(shift: CashShift) {
    const summary = await this.summary(shift);
    const until = shift.closedAt ?? this.clock.now();
    const [movements, topups, walletSessions, staff, club] = await Promise.all([
      this.movements(shift.id),
      this.prisma.payment.findMany({
        where: {
          shiftId: shift.id,
          provider: PaymentProvider.CASH,
          status: PaymentStatus.COMPLETED,
        },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          amount: true,
          createdAt: true,
          user: { select: { firstName: true, phone: true } },
        },
      }),
      this.prisma.ledgerEntry.aggregate({
        where: {
          clubId: shift.clubId,
          type: 'SESSION_CHARGE',
          createdAt: { gte: shift.openedAt, lte: until },
        },
        _sum: { amount: true },
      }),
      this.prisma.user.findMany({
        where: { id: { in: [shift.openedById, ...(shift.closedById ? [shift.closedById] : [])] } },
        select: { id: true, login: true, firstName: true },
      }),
      this.prisma.club.findUniqueOrThrow({
        where: { id: shift.clubId },
        select: { name: true, address: true, timezone: true },
      }),
    ]);
    const who = (id: string | null) => staff.find((u) => u.id === id) ?? null;
    return {
      club,
      ...shiftDto(summary),
      openedBy: who(shift.openedById),
      closedBy: who(shift.closedById),
      movements: movements.map((m) => ({
        id: m.id,
        type: m.type,
        amount: m.amount,
        reason: m.reason,
        createdAt: m.createdAt,
        staff: m.staff,
      })),
      topups,
      /** Hamyondan o'yin uchun yechilgan (manfiy ledger yig'indisi musbatga) — kassaga kirmaydi */
      walletSessions: -(walletSessions._sum.amount ?? 0n),
    };
  }

  list(clubId: string, limit: number) {
    return this.prisma.cashShift.findMany({
      where: { clubId },
      orderBy: { openedAt: 'desc' },
      take: limit,
    });
  }

  async get(clubId: string, shiftId: string) {
    const shift = await this.prisma.cashShift.findFirst({ where: { id: shiftId, clubId } });
    if (!shift) throw new NotFoundException('Smena topilmadi');
    return shift;
  }
}

/** API javobi: pul — satr, farq — sanalgan − kutilgan. */
export function shiftDto(s: ShiftSummary) {
  const { shift } = s;
  return {
    id: shift.id,
    clubId: shift.clubId,
    openedById: shift.openedById,
    openedAt: shift.openedAt,
    closedById: shift.closedById,
    closedAt: shift.closedAt,
    note: shift.note,
    openingCash: shift.openingCash,
    cashSessions: s.cashSessions,
    cashSessionCount: s.cashSessionCount,
    activeCashSessions: s.activeCashSessions,
    cashOrders: s.cashOrders,
    cashOrderCount: s.cashOrderCount,
    unpaidCashOrders: s.unpaidCashOrders,
    cashTopups: s.cashTopups,
    walletOrders: s.walletOrders,
    deposits: s.deposits,
    withdrawals: s.withdrawals,
    expectedCash: shift.expectedCash ?? s.expectedCash,
    countedCash: shift.countedCash,
    difference:
      shift.countedCash === null
        ? null
        : shift.countedCash - (shift.expectedCash ?? s.expectedCash),
  };
}
