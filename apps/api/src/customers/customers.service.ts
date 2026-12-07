import { Injectable, NotFoundException } from '@nestjs/common';
import { LedgerType, PaymentProvider, PaymentStatus, Prisma } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { ShiftsService } from '../cash/shifts.service';
import { WalletService } from '../wallet/wallet.service';

const customerSelect = {
  id: true,
  firstName: true,
  phone: true,
  telegramId: true,
  wallet: { select: { balance: true, bonusBalance: true } },
} as const;

type CustomerRow = Prisma.UserGetPayload<{ select: typeof customerSelect }>;

function toCustomerDto(u: CustomerRow) {
  return {
    id: u.id,
    firstName: u.firstName,
    phone: u.phone,
    telegramId: u.telegramId,
    balance: u.wallet?.balance ?? 0n,
    bonusBalance: u.wallet?.bonusBalance ?? 0n,
  };
}

/**
 * Kassir: mijozni topish va naqd pulda balans to'ldirish. Mijozlar hamyoni umumiy (barcha
 * klublarda), shuning uchun qidiruv faqat hamyoni bor (Telegram orqali kelgan) foydalanuvchilar
 * orasida va natija soni cheklangan.
 */
@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wallets: WalletService,
    private readonly shifts: ShiftsService,
    private readonly notifications: NotificationsService,
  ) {}

  async search(q: string) {
    const digits = q.replace(/\D/g, '');
    const numeric = digits.length > 0 && digits.length === q.replace(/[\s+()-]/g, '').length;
    const or: Prisma.UserWhereInput[] = [];
    if (numeric && digits.length >= 4) {
      or.push({ phone: { contains: digits } });
      if (digits.length <= 15) or.push({ telegramId: BigInt(digits) });
    }
    if (!numeric) or.push({ firstName: { contains: q, mode: 'insensitive' } });
    if (or.length === 0) return [];
    const users = await this.prisma.user.findMany({
      where: { wallet: { isNot: null }, OR: or },
      select: customerSelect,
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
    return users.map(toCustomerDto);
  }

  /**
   * Naqd to'ldirish: ochiq smena shart. Payment(CASH) va TOPUP ledger yozuvi bitta
   * tranzaksiyada. `requestId` Payment.externalId sifatida saqlanadi — takroriy so'rov
   * (ikki marta bosish, tarmoq qayta urinishi) ikkinchi marta pul qo'shmaydi.
   */
  async cashTopup(
    clubId: string,
    userId: string,
    staffUserId: string,
    amount: bigint,
    requestId: string,
  ) {
    const existing = await this.prisma.payment.findUnique({
      where: { provider_externalId: { provider: PaymentProvider.CASH, externalId: requestId } },
    });
    if (existing) return this.result(existing.id, existing.userId);

    const shift = await this.shifts.requireOpen(clubId);
    const wallet = await this.prisma.wallet.findUnique({ where: { userId } });
    if (!wallet) throw new NotFoundException('Mijoz topilmadi');

    let paymentId: string;
    try {
      paymentId = await this.prisma.$transaction(
        async (tx) => {
          const payment = await tx.payment.create({
            data: {
              userId,
              provider: PaymentProvider.CASH,
              amount,
              status: PaymentStatus.COMPLETED,
              externalId: requestId,
              clubId,
              createdById: staffUserId,
              shiftId: shift.id,
            },
          });
          await this.wallets.credit(
            {
              walletId: wallet.id,
              amount,
              type: LedgerType.TOPUP,
              refId: payment.id,
              clubId,
              idempotencyKey: 'payment:' + payment.id,
            },
            tx,
          );
          return payment.id;
        },
        { maxWait: 10_000, timeout: 15_000 },
      );
    } catch (err) {
      // Parallel takroriy so'rov: birinchisi yozib bo'ldi
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const dup = await this.prisma.payment.findUniqueOrThrow({
          where: { provider_externalId: { provider: PaymentProvider.CASH, externalId: requestId } },
        });
        return this.result(dup.id, dup.userId);
      }
      throw err;
    }
    void this.notifications.topup(userId, amount);
    return this.result(paymentId, userId);
  }

  /**
   * Hamyonni qo'lda tuzatish (egasi/administrator): + qaytarish/kompensatsiya, − ushlab qolish.
   * MANUAL ledger yozuvi klub nomidan (`clubId`), `adjust:<requestId>` — takroriy so'rov ikki
   * marta yozmaydi. Manfiy tuzatishda balans yetmasa 402. Kassaga ta'sir qilmaydi.
   */
  async adjust(clubId: string, userId: string, amount: bigint, requestId: string) {
    const wallet = await this.prisma.wallet.findUnique({ where: { userId } });
    if (!wallet) throw new NotFoundException('Mijoz topilmadi');
    const op = {
      walletId: wallet.id,
      amount: amount < 0n ? -amount : amount,
      type: LedgerType.MANUAL,
      refId: requestId,
      clubId,
      idempotencyKey: 'adjust:' + requestId,
    };
    try {
      if (amount > 0n) await this.wallets.credit(op);
      else await this.wallets.debit(op);
    } catch (err) {
      // Parallel takroriy so'rov: birinchisi yozib bo'ldi
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
    }
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: customerSelect,
    });
    return { amount, customer: toCustomerDto(user) };
  }

  /**
   * Boshqa dasturdan mijozlarni import qilish (egasi). Telefon bo'yicha: yo'q bo'lsa yangi mijoz
   * (Telegram'siz — keyin Mini App'da raqamini tasdiqlasa, balansi Telegram hamyoniga o'tadi),
   * bor bo'lsa — o'sha. Balans MANUAL yozuv bilan klub nomidan; `import:<club>:<requestId>:<tel>`
   * kaliti qayta yuborishda ikki marta qo'shmaydi.
   */
  async importCustomers(
    clubId: string,
    rows: { phone: string; name?: string; balance?: bigint }[],
    requestId: string,
  ) {
    let created = 0;
    let existing = 0;
    let credited = 0;
    let totalCredited = 0n;
    for (const row of rows) {
      let user = await this.prisma.user.findUnique({
        where: { phone: row.phone },
        include: { wallet: true },
      });
      if (user) {
        existing++;
        if (!user.wallet) {
          await this.prisma.wallet.create({ data: { userId: user.id } });
          user = await this.prisma.user.findUniqueOrThrow({
            where: { id: user.id },
            include: { wallet: true },
          });
        }
      } else {
        try {
          user = await this.prisma.user.create({
            data: { phone: row.phone, firstName: row.name || null, wallet: { create: {} } },
            include: { wallet: true },
          });
          created++;
        } catch (err) {
          if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'))
            throw err;
          user = await this.prisma.user.findUniqueOrThrow({
            where: { phone: row.phone },
            include: { wallet: true },
          });
          existing++;
        }
      }
      if (row.balance && row.balance > 0n) {
        const key = 'import:' + clubId + ':' + requestId + ':' + row.phone;
        const before = await this.prisma.ledgerEntry.count({ where: { idempotencyKey: key } });
        await this.wallets.credit({
          walletId: user.wallet!.id,
          amount: row.balance,
          type: LedgerType.MANUAL,
          refId: requestId,
          clubId,
          idempotencyKey: key,
        });
        if (before === 0) {
          credited++;
          totalCredited += row.balance;
        }
      }
    }
    return { total: rows.length, created, existing, credited, totalCredited };
  }

  private async result(paymentId: string, userId: string) {
    const [payment, user] = await Promise.all([
      this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } }),
      this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: customerSelect }),
    ]);
    return {
      paymentId: payment.id,
      amount: payment.amount,
      shiftId: payment.shiftId,
      createdAt: payment.createdAt,
      customer: toCustomerDto(user),
    };
  }
}
