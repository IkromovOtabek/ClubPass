import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  LedgerAccount,
  LedgerType,
  Prisma,
  WalletHoldStatus,
  type LedgerEntry,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { holdSpent, holdStateOf } from './hold-state';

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
  /** Qaysi hisob (standart — asosiy) */
  account?: LedgerAccount;
}

/** `charge()` natijasi: ikkala hisobning yangi balansi va qaysi hisobdan qancha yechilgani. */
export interface ChargeResult {
  balance: bigint;
  bonusBalance: bigint;
  fromBonus: bigint;
  fromMain: bigint;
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
  LedgerType.CASHBACK,
  LedgerType.PROMO_BONUS,
  LedgerType.BIRTHDAY_BONUS,
];
/** Faqat bonus hisobiga yoziladigan turlar */
const BONUS_ONLY: LedgerType[] = [
  LedgerType.CASHBACK,
  LedgerType.PROMO_BONUS,
  LedgerType.BIRTHDAY_BONUS,
];
/** Bonusdan to'lash mumkin bo'lgan chiqimlar (o'yin vaqti va bar) */
const BONUS_PAYABLE: LedgerType[] = [LedgerType.SESSION_CHARGE, LedgerType.ORDER_CHARGE];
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
    const account = op.account ?? LedgerAccount.MAIN;
    if (BONUS_ONLY.includes(op.type) !== (account === LedgerAccount.BONUS)) {
      throw new Error('credit: ' + op.type + ' uchun hisob noto‘g‘ri');
    }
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
    if (op.account === LedgerAccount.BONUS && !BONUS_PAYABLE.includes(op.type)) {
      throw new Error('debit: ' + op.type + ' bonusdan to‘lanmaydi');
    }
    return this.run((t) => this.apply(t, op, -op.amount), tx);
  }

  /**
   * O'yin vaqti / bar to'lovi: avval bonus hisobidan, yetmagani asosiy hisobdan. Ikkalasi
   * birga yetmasa — InsufficientFundsException (hech narsa yechilmaydi). Idempotent: asosiy
   * qism `idempotencyKey`, bonus qismi `idempotencyKey + ':bonus'` bilan yoziladi.
   */
  async charge(op: LedgerOp, tx?: Tx): Promise<ChargeResult> {
    if (!BONUS_PAYABLE.includes(op.type))
      throw new Error('charge: ruxsat etilmagan tur ' + op.type);
    if (!op.clubId) throw new Error('charge: clubId majburiy');
    if (op.amount <= 0n) throw new Error("Summa musbat bo'lishi kerak");
    return this.run(async (t) => {
      const w = await this.lock(t, op.walletId);
      const key = op.idempotencyKey;
      if (key) {
        const existing = await t.ledgerEntry.findMany({
          where: { idempotencyKey: { in: [key, key + ':bonus'] } },
        });
        if (existing.length > 0) {
          const fromBonus = -(
            existing.find((e) => e.account === LedgerAccount.BONUS)?.amount ?? 0n
          );
          const fromMain = -(existing.find((e) => e.account === LedgerAccount.MAIN)?.amount ?? 0n);
          if (
            existing.some((e) => e.walletId !== op.walletId) ||
            fromBonus + fromMain !== op.amount
          ) {
            throw new ConflictException('idempotencyKey boshqa amal uchun ishlatilgan');
          }
          return { balance: w.balance, bonusBalance: w.bonusBalance, fromBonus, fromMain };
        }
      }
      if (w.balance + w.bonusBalance < op.amount) throw new InsufficientFundsException();
      const fromBonus = w.bonusBalance < op.amount ? w.bonusBalance : op.amount;
      const fromMain = op.amount - fromBonus;
      const bonusBalance = w.bonusBalance - fromBonus;
      const balance = w.balance - fromMain;
      await t.wallet.update({ where: { id: op.walletId }, data: { balance, bonusBalance } });
      const base = { walletId: op.walletId, type: op.type, refId: op.refId, clubId: op.clubId };
      if (fromBonus > 0n) {
        await t.ledgerEntry.create({
          data: {
            ...base,
            account: LedgerAccount.BONUS,
            amount: -fromBonus,
            balanceAfter: bonusBalance,
            idempotencyKey: key ? key + ':bonus' : undefined,
          },
        });
      }
      if (fromMain > 0n) {
        await t.ledgerEntry.create({
          data: {
            ...base,
            account: LedgerAccount.MAIN,
            amount: -fromMain,
            balanceAfter: balance,
            idempotencyKey: key,
            commissionTiyin: await this.commission(t, op, fromMain),
          },
        });
      }
      return { balance, bonusBalance, fromBonus, fromMain };
    }, tx);
  }

  /**
   * Hisoblar bo'yicha aniq summalar (musbat — kirim, manfiy — chiqim): pul ushlash/qaytarish va
   * glavniyda allaqachon bo'lingan yechimlar. Nol qism yozilmaydi. Kalitlar `charge()` bilan bir xil.
   */
  async applySplit(
    op: Omit<LedgerOp, 'amount' | 'account'>,
    parts: { main: bigint; bonus: bigint },
    tx: Tx,
  ): Promise<void> {
    if (op.type !== LedgerType.HOLD) {
      if (!BONUS_PAYABLE.includes(op.type) || parts.main > 0n || parts.bonus > 0n || !op.clubId) {
        throw new Error('applySplit: ruxsat etilmagan amal ' + op.type);
      }
    }
    const rows = [
      [LedgerAccount.BONUS, parts.bonus, ':bonus'],
      [LedgerAccount.MAIN, parts.main, ''],
    ] as const;
    for (const [account, delta, suffix] of rows) {
      if (delta === 0n) continue;
      const amount = delta < 0n ? -delta : delta;
      const idempotencyKey = op.idempotencyKey && op.idempotencyKey + suffix;
      await this.apply(tx, { ...op, account, amount, idempotencyKey }, delta);
    }
  }

  /**
   * `charge()` bilan yechilgan summani o'sha hisoblarga qaytaradi (bekor qilingan buyurtma).
   * `chargeKey` — yechimdagi idempotencyKey; qaytarish kaliti `refundKey` (+ ':bonus').
   */
  async refundCharge(
    walletId: string,
    chargeKey: string,
    refundKey: string,
    tx?: Tx,
  ): Promise<{ toMain: bigint; toBonus: bigint }> {
    return this.run(async (t) => {
      const charges = await t.ledgerEntry.findMany({
        where: { walletId, idempotencyKey: { in: [chargeKey, chargeKey + ':bonus'] } },
      });
      let toMain = 0n;
      let toBonus = 0n;
      for (const c of charges) {
        const bonus = c.account === LedgerAccount.BONUS;
        await this.apply(
          t,
          {
            walletId,
            amount: -c.amount,
            type: LedgerType.REFUND,
            refId: c.refId ?? undefined,
            clubId: c.clubId ?? undefined,
            account: c.account,
            idempotencyKey: refundKey + (bonus ? ':bonus' : ''),
          },
          -c.amount,
        );
        if (bonus) toBonus += -c.amount;
        else toMain += -c.amount;
      }
      return { toMain, toBonus };
    }, tx);
  }

  async getByUserId(userId: string) {
    const wallet = await this.prisma.wallet.findUnique({ where: { userId } });
    if (!wallet) throw new NotFoundException('Hamyon topilmadi');
    return wallet;
  }

  /** Glavniy klubdagi o'yin uchun ushlab turilgan, hali sarflanmagan pul */
  async heldFor(userId: string): Promise<bigint> {
    const h = await this.prisma.walletHold.findFirst({
      where: { userId, status: { not: WalletHoldStatus.SETTLED } },
    });
    return h ? h.main + h.bonus - holdSpent(holdStateOf(h)).total : 0n;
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
        account: true,
        createdAt: true,
      },
    });
  }

  private run<T>(fn: (tx: Tx) => Promise<T>, tx?: Tx): Promise<T> {
    if (tx) return fn(tx);
    return this.prisma.$transaction(fn, { maxWait: 10_000, timeout: 15_000 });
  }

  async lock(tx: Tx, walletId: string): Promise<{ balance: bigint; bonusBalance: bigint }> {
    const rows = await tx.$queryRaw<{ balance: bigint; bonusBalance: bigint }[]>`
      SELECT "balance", "bonusBalance" FROM "Wallet" WHERE "id" = ${walletId}::uuid FOR UPDATE`;
    const current = rows[0];
    if (!current) throw new NotFoundException('Hamyon topilmadi');
    return current;
  }

  private async commission(tx: Tx, op: LedgerOp, amount: bigint): Promise<bigint | undefined> {
    if (op.type !== LedgerType.SESSION_CHARGE || !op.clubId) return undefined;
    const club = await tx.club.findUniqueOrThrow({
      where: { id: op.clubId },
      select: { commissionBps: true },
    });
    return (amount * BigInt(club.commissionBps)) / 10_000n;
  }

  private async apply(tx: Tx, op: LedgerOp, delta: bigint): Promise<LedgerEntry> {
    if (op.amount <= 0n) throw new Error("Summa musbat bo'lishi kerak");
    const account = op.account ?? LedgerAccount.MAIN;
    const bonus = account === LedgerAccount.BONUS;
    const w = await this.lock(tx, op.walletId);
    const current = { balance: bonus ? w.bonusBalance : w.balance };

    // Qulf olingandan keyin tekshiriladi — shu hamyon uchun poyga holati bo'lmaydi
    if (op.idempotencyKey) {
      const existing = await tx.ledgerEntry.findUnique({
        where: { idempotencyKey: op.idempotencyKey },
      });
      if (existing) {
        if (
          existing.walletId !== op.walletId ||
          existing.amount !== delta ||
          existing.type !== op.type ||
          existing.account !== account
        ) {
          throw new ConflictException('idempotencyKey boshqa amal uchun ishlatilgan');
        }
        return existing;
      }
    }

    const balanceAfter = current.balance + delta;
    if (balanceAfter < 0n) throw new InsufficientFundsException();

    await tx.wallet.update({
      where: { id: op.walletId },
      data: bonus ? { bonusBalance: balanceAfter } : { balance: balanceAfter },
    });
    return tx.ledgerEntry.create({
      data: {
        walletId: op.walletId,
        account,
        amount: delta,
        type: op.type,
        refId: op.refId,
        clubId: op.clubId,
        idempotencyKey: op.idempotencyKey,
        balanceAfter,
        commissionTiyin: !bonus && delta < 0n ? await this.commission(tx, op, -delta) : undefined,
      },
    });
  }
}
