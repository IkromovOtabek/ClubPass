import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { LedgerType, Prisma, type LedgerEntry } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type Tx = Prisma.TransactionClient;

export interface LedgerOp {
  walletId: string;
  /** Musbat summa, tiyinda. Yo'nalishni credit()/debit() belgilaydi. */
  amount: bigint;
  type: LedgerType;
  refId?: string;
  /** SESSION_CHARGE uchun majburiy (settlement shu bo'yicha). */
  clubId?: string;
  /** Takroriy so'rovda ikkinchi yozuv yaratilmaydi, birinchisi qaytadi. */
  idempotencyKey?: string;
}

export class InsufficientFundsException extends HttpException {
  constructor() {
    super(
      { statusCode: HttpStatus.PAYMENT_REQUIRED, message: 'Balans yetarli emas' },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}

const CREDIT_TYPES: LedgerType[] = [
  LedgerType.TOPUP,
  LedgerType.REFUND,
  LedgerType.MANUAL,
  LedgerType.BOOKING_REFUND,
];
const DEBIT_TYPES: LedgerType[] = [
  LedgerType.SESSION_CHARGE,
  LedgerType.ORDER_CHARGE,
  LedgerType.MANUAL,
  LedgerType.TOPUP_REVERSAL,
  LedgerType.BOOKING_DEPOSIT,
];

/**
 * Hamyon balansi FAQAT shu servis orqali o'zgaradi: har bir o'zgarish tranzaksiya ichida,
 * wallet qatori `SELECT ... FOR UPDATE` bilan qulflanadi va LedgerEntry yoziladi.
 */
@Injectable()
export class WalletService {
  constructor(private readonly prisma: PrismaService) {}

  /** Balansni oshiradi. `tx` berilsa — tashqi tranzaksiya ichida ishlaydi. */
  async credit(op: LedgerOp, tx?: Tx): Promise<LedgerEntry> {
    if (!CREDIT_TYPES.includes(op.type)) throw new Error('credit: ruxsat etilmagan tur ' + op.type);
    return this.run((t) => this.apply(t, op, op.amount), tx);
  }

  /** Balansni kamaytiradi. Balans yetmasa InsufficientFundsException. */
  async debit(op: LedgerOp, tx?: Tx): Promise<LedgerEntry> {
    if (!DEBIT_TYPES.includes(op.type)) throw new Error('debit: ruxsat etilmagan tur ' + op.type);
    if (
      (op.type === LedgerType.SESSION_CHARGE ||
        op.type === LedgerType.ORDER_CHARGE ||
        op.type === LedgerType.BOOKING_DEPOSIT) &&
      !op.clubId
    ) {
      throw new Error('debit: ' + op.type + ' uchun clubId majburiy');
    }
    return this.run((t) => this.apply(t, op, -op.amount), tx);
  }

  async getByUserId(userId: string) {
    const wallet = await this.prisma.wallet.findUnique({ where: { userId } });
    if (!wallet) throw new NotFoundException('Hamyon topilmadi');
    return wallet;
  }

  listEntries(walletId: string, limit: number, cursor?: string) {
    return this.prisma.ledgerEntry.findMany({
      where: { walletId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        amount: true,
        type: true,
        refId: true,
        clubId: true,
        balanceAfter: true,
        createdAt: true,
      },
    });
  }

  private run<T>(fn: (tx: Tx) => Promise<T>, tx?: Tx): Promise<T> {
    if (tx) return fn(tx);
    return this.prisma.$transaction(fn, { maxWait: 10_000, timeout: 15_000 });
  }

  private async apply(tx: Tx, op: LedgerOp, delta: bigint): Promise<LedgerEntry> {
    if (op.amount <= 0n) throw new Error("Summa musbat bo'lishi kerak");

    const rows = await tx.$queryRaw<{ balance: bigint }[]>`
      SELECT "balance" FROM "Wallet" WHERE "id" = ${op.walletId}::uuid FOR UPDATE`;
    const current = rows[0];
    if (!current) throw new NotFoundException('Hamyon topilmadi');

    // Qulf olingandan keyin tekshiriladi — shu hamyon uchun poyga holati bo'lmaydi
    if (op.idempotencyKey) {
      const existing = await tx.ledgerEntry.findUnique({
        where: { idempotencyKey: op.idempotencyKey },
      });
      if (existing) {
        if (
          existing.walletId !== op.walletId ||
          existing.amount !== delta ||
          existing.type !== op.type
        ) {
          throw new ConflictException('idempotencyKey boshqa amal uchun ishlatilgan');
        }
        return existing;
      }
    }

    const balanceAfter = current.balance + delta;
    if (balanceAfter < 0n) throw new InsufficientFundsException();

    await tx.wallet.update({ where: { id: op.walletId }, data: { balance: balanceAfter } });
    return tx.ledgerEntry.create({
      data: {
        walletId: op.walletId,
        amount: delta,
        type: op.type,
        refId: op.refId,
        clubId: op.clubId,
        idempotencyKey: op.idempotencyKey,
        balanceAfter,
      },
    });
  }
}
