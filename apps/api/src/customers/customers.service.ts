import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClubStatus, LedgerType, PaymentProvider, PaymentStatus, Prisma } from '@prisma/client';
import { ShiftsService } from '../cash/shifts.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { WalletService } from '../wallet/wallet.service';
import {
  lockActiveClubWalletFunding,
  requireActiveClubWalletFunding,
  spendClubWalletFunding,
} from './club-wallet-funding';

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

function scope(clubId: string): Prisma.UserWhereInput {
  return { clubCustomers: { some: { clubId, club: { status: ClubStatus.ACTIVE } } } };
}

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wallets: WalletService,
    private readonly shifts: ShiftsService,
    private readonly notifications: NotificationsService,
  ) {}

  async walletClubs(userId: string) {
    const clubs = await this.prisma.club.findMany({
      where: { OR: [{ status: ClubStatus.ACTIVE }, { customers: { some: { userId } } }] },
      select: {
        id: true,
        name: true,
        address: true,
        status: true,
        customers: { where: { userId }, select: { userId: true } },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return clubs.map(({ status, customers, ...club }) => ({
      ...club,
      available: status === ClubStatus.ACTIVE,
      allowed: customers.length > 0,
    }));
  }

  async allowClub(userId: string, clubId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockActiveClubWalletFunding(tx, clubId);
      await tx.clubCustomer.createMany({ data: { clubId, userId }, skipDuplicates: true });
    });
  }

  async revokeClub(userId: string, clubId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // Wait for an in-flight top-up or adjustment before revoking this authorization.
      await tx.$queryRaw`SELECT "id" FROM "Club" WHERE "id" = ${clubId}::uuid FOR NO KEY UPDATE`;
      await tx.clubCustomer.deleteMany({ where: { clubId, userId } });
    });
  }

  async search(clubId: string, q: string) {
    const club = await this.prisma.club.findUnique({
      where: { id: clubId },
      select: { status: true },
    });
    requireActiveClubWalletFunding(club?.status);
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
      where: { ...scope(clubId), wallet: { isNot: null }, OR: or },
      select: customerSelect,
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
    return users.map(toCustomerDto);
  }

  /** Naqd to'ldirish, klub zaxirasidan o'tkazma va ledger yozuvi bitta tranzaksiyada. */
  async cashTopup(
    clubId: string,
    userId: string,
    staffUserId: string | null,
    amount: bigint,
    requestId: string,
    /** Pul glavniydagi kassada qabul qilingan: ochiq smena u yerda tekshirilgan */
    remote?: { shiftId: string | null },
  ) {
    const paymentKey = {
      provider_externalId: { provider: PaymentProvider.CASH, externalId: requestId },
    };
    const replay = async (tx: Prisma.TransactionClient) => {
      const payment = await tx.payment.findUnique({ where: paymentKey });
      if (
        payment &&
        (payment.clubId !== clubId || payment.userId !== userId || payment.amount !== amount)
      ) {
        throw new ConflictException('So‘rov ID boshqa amal uchun ishlatilgan');
      }
      return payment;
    };

    const result = await this.prisma
      .$transaction(async (tx) => {
        const wallet = await this.customerWallet(tx, clubId, userId);
        const existing = await replay(tx);
        if (existing) return { payment: existing, created: false };

        const shiftId = remote ? remote.shiftId : (await this.shifts.lockOpen(tx, clubId)).id;
        await lockActiveClubWalletFunding(tx, clubId);
        await this.customerWallet(tx, clubId, userId);
        const duplicate = await replay(tx);
        if (duplicate) return { payment: duplicate, created: false };

        await spendClubWalletFunding(tx, clubId, amount);
        const payment = await tx.payment.create({
          data: {
            userId,
            provider: PaymentProvider.CASH,
            amount,
            status: PaymentStatus.COMPLETED,
            externalId: requestId,
            clubId,
            createdById: staffUserId,
            shiftId,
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
        return { payment, created: true };
      })
      .catch(async (error: unknown) => {
        if (
          !(error instanceof ConflictException) &&
          !(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        )
          throw error;
        await this.customerWallet(this.prisma, clubId, userId);
        const payment = await replay(this.prisma);
        if (!payment) throw error;
        return { payment, created: false };
      });

    if (result.created) void this.notifications.topup(userId, amount);
    const customer = await this.prisma.user.findFirstOrThrow({
      where: { id: userId, ...scope(clubId) },
      select: customerSelect,
    });
    return {
      paymentId: result.payment.id,
      amount: result.payment.amount,
      shiftId: result.payment.shiftId,
      createdAt: result.payment.createdAt,
      customer: toCustomerDto(customer),
    };
  }

  async adjust(clubId: string, userId: string, amount: bigint, requestId: string) {
    if (amount <= 0n) throw new ForbiddenException('Xodim mijoz hamyonidan pul yecha olmaydi');
    const customer = await this.prisma.$transaction(async (tx) => {
      await lockActiveClubWalletFunding(tx, clubId);
      const wallet = await this.customerWallet(tx, clubId, userId);
      const key = `adjust:${clubId}:${requestId}`;
      const existing = await tx.ledgerEntry.findUnique({ where: { idempotencyKey: key } });
      const previous =
        existing ??
        (await tx.ledgerEntry.findFirst({
          where: { idempotencyKey: 'adjust:' + requestId, clubId },
        }));
      if (previous && (previous.walletId !== wallet.id || previous.amount !== amount)) {
        throw new ConflictException('So‘rov ID boshqa amal uchun ishlatilgan');
      }
      if (!previous) {
        await spendClubWalletFunding(tx, clubId, amount);
        await this.wallets.credit(
          {
            walletId: wallet.id,
            amount,
            type: LedgerType.MANUAL,
            refId: requestId,
            clubId,
            idempotencyKey: key,
          },
          tx,
        );
      }
      return tx.user.findUniqueOrThrow({ where: { id: userId }, select: customerSelect });
    });
    return { amount, customer: toCustomerDto(customer) };
  }

  /** Importdagi aniq telefon uchun zaxiradan o'tkazma. Javob global hisob mavjudligini oshkor qilmaydi. */
  async importCustomers(
    clubId: string,
    rows: { phone: string; name?: string; balance?: bigint }[],
    requestId: string,
  ) {
    const unique = new Set(rows.map((row) => row.phone));
    if (unique.size !== rows.length)
      throw new ConflictException('Importda telefon raqami takrorlangan');
    return this.prisma.$transaction(
      async (tx) => {
        const available = await lockActiveClubWalletFunding(tx, clubId);
        const batch = rows.map((row) => ({
          ...row,
          key: `import:${clubId}:${requestId}:${row.phone}`,
        }));
        const existing = new Map(
          (
            await tx.ledgerEntry.findMany({
              where: { idempotencyKey: { in: batch.map((row) => row.key) } },
              select: { idempotencyKey: true, amount: true },
            })
          ).map((row) => [row.idempotencyKey, row.amount]),
        );
        const pending = batch.filter((row) => {
          const previous = existing.get(row.key);
          if (previous !== undefined && previous !== (row.balance ?? 0n)) {
            throw new ConflictException('So‘rov ID boshqa amal uchun ishlatilgan');
          }
          return previous === undefined && (row.balance ?? 0n) > 0n;
        });
        const totalCredited = pending.reduce((total, row) => total + row.balance!, 0n);
        if (totalCredited > available) {
          throw new HttpException(
            {
              code: 'CLUB_WALLET_FUNDING_INSUFFICIENT',
              message: 'Klub hamyon zaxirasi yetarli emas',
            },
            HttpStatus.PAYMENT_REQUIRED,
          );
        }
        if (totalCredited > 0n) await spendClubWalletFunding(tx, clubId, totalCredited);

        const ordered = batch.toSorted((a, b) => a.phone.localeCompare(b.phone));
        await tx.user.createMany({
          data: ordered.map((row) => ({ phone: row.phone, firstName: row.name || null })),
          skipDuplicates: true,
        });
        const users = await tx.$queryRaw<{ id: string; phone: string }[]>`
        SELECT "id", "phone" FROM "User"
        WHERE "phone" IN (${Prisma.join(ordered.map((row) => row.phone))})
        ORDER BY "id" FOR NO KEY UPDATE`;
        const byPhone = new Map(users.map((u) => [u.phone, u.id]));
        await tx.wallet.createMany({
          data: users.map((u) => ({ userId: u.id })),
          skipDuplicates: true,
        });
        const wallets = await tx.wallet.findMany({
          where: { userId: { in: users.map((u) => u.id) } },
        });
        const byUser = new Map(wallets.map((wallet) => [wallet.userId, wallet.id]));
        for (const row of pending.toSorted((a, b) => a.phone.localeCompare(b.phone))) {
          const walletId = byUser.get(byPhone.get(row.phone)!);
          if (!walletId)
            throw new ConflictException('Telefon egasi o‘zgardi. Importni qayta yuboring');
          await this.wallets.credit(
            {
              walletId,
              amount: row.balance!,
              type: LedgerType.MANUAL,
              refId: requestId,
              clubId,
              idempotencyKey: row.key,
            },
            tx,
          );
        }
        return { total: rows.length, credited: pending.length, totalCredited };
      },
      { maxWait: 10_000, timeout: 60_000 },
    );
  }

  private async customerWallet(tx: Prisma.TransactionClient, clubId: string, userId: string) {
    const user = await tx.user.findFirst({
      where: { id: userId, ...scope(clubId) },
      select: { wallet: { select: { id: true } } },
    });
    if (!user?.wallet) throw new NotFoundException('Mijoz bu klubga ruxsat bermagan');
    return user.wallet;
  }
}
