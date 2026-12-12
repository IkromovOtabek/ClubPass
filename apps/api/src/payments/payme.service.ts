import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentProvider, PaymentStatus, Prisma, type Payment } from '@prisma/client';
import { timingSafeEqual } from 'node:crypto';
import type { Env } from '../config/env';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { InsufficientFundsException } from '../wallet/wallet.service';
import { PaymentsService } from './payments.service';

/** Payme Merchant API xato kodlari */
export const PaymeError = {
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  Unauthorized: -32504,
  System: -32400,
  WrongAmount: -31001,
  TransactionNotFound: -31003,
  CannotCancel: -31007,
  CannotPerform: -31008,
  /** -31050..-31099: hisob (account) xatolari */
  AccountNotFound: -31050,
  AccountBusy: -31099,
} as const;

/** Tranzaksiya holatlari */
const State = { Created: 1, Performed: 2, CancelledBeforePerform: -1, CancelledAfterPerform: -2 };
/** Bekor qilish sababi: tranzaksiya muddati o'tdi */
const REASON_TIMEOUT = 4;

const MESSAGES: Record<number, { ru: string; uz: string; en: string }> = {
  [PaymeError.Unauthorized]: {
    ru: 'Недостаточно привилегий',
    uz: 'Ruxsat yetarli emas',
    en: 'Insufficient privileges',
  },
  [PaymeError.WrongAmount]: { ru: 'Неверная сумма', uz: "Summa noto'g'ri", en: 'Wrong amount' },
  [PaymeError.TransactionNotFound]: {
    ru: 'Транзакция не найдена',
    uz: 'Tranzaksiya topilmadi',
    en: 'Transaction not found',
  },
  [PaymeError.CannotCancel]: {
    ru: 'Невозможно отменить транзакцию',
    uz: "Tranzaksiyani bekor qilib bo'lmaydi",
    en: 'Unable to cancel transaction',
  },
  [PaymeError.CannotPerform]: {
    ru: 'Невозможно выполнить операцию',
    uz: "Amalni bajarib bo'lmaydi",
    en: 'Unable to perform operation',
  },
  [PaymeError.AccountNotFound]: {
    ru: 'Платёж не найден',
    uz: "To'lov topilmadi",
    en: 'Payment not found',
  },
  [PaymeError.AccountBusy]: {
    ru: 'Платёж уже обрабатывается',
    uz: "To'lov boshqa tranzaksiyada",
    en: 'Payment is being processed',
  },
  [PaymeError.MethodNotFound]: {
    ru: 'Метод не найден',
    uz: 'Metod topilmadi',
    en: 'Method not found',
  },
  [PaymeError.InvalidRequest]: {
    ru: 'Неверный запрос',
    uz: "So'rov noto'g'ri",
    en: 'Invalid request',
  },
  [PaymeError.ParseError]: { ru: 'Ошибка разбора', uz: "JSON noto'g'ri", en: 'Parse error' },
  [PaymeError.System]: { ru: 'Системная ошибка', uz: 'Tizim xatosi', en: 'System error' },
};

export class PaymeRpcError extends Error {
  constructor(
    readonly code: number,
    readonly data?: string,
  ) {
    super('payme ' + code);
  }
}

type Params = Record<string, unknown>;

const ms = (d: Date | null | undefined) => (d ? d.getTime() : 0);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Payme Merchant API (JSON-RPC 2.0). Hisob maydoni: `account.payment_id` = Payment.id.
 * Summa tiyinda. Har bir so'rov `Authorization: Basic base64(Paycom:<KEY>)` bilan.
 */
@Injectable()
export class PaymeService {
  private readonly logger = new Logger(PaymeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly payments: PaymentsService,
    private readonly clock: ClockService,
  ) {}

  /** JSON-RPC javobi: doim HTTP 200 */
  async handle(authHeader: string | undefined, body: unknown) {
    const req = (body ?? {}) as { id?: unknown; method?: unknown; params?: unknown };
    const id = req.id ?? null;
    try {
      if (!this.authorized(authHeader)) throw new PaymeRpcError(PaymeError.Unauthorized);
      if (typeof req.method !== 'string' || typeof req.params !== 'object' || !req.params) {
        throw new PaymeRpcError(PaymeError.InvalidRequest);
      }
      const result = await this.dispatch(req.method, req.params as Params);
      return { jsonrpc: '2.0', id, result };
    } catch (err) {
      if (err instanceof PaymeRpcError) {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: err.code,
            message: MESSAGES[err.code] ?? MESSAGES[PaymeError.System],
            ...(err.data && { data: err.data }),
          },
        };
      }
      this.logger.error('Payme xatosi: ' + String(err));
      return {
        jsonrpc: '2.0',
        id,
        error: { code: PaymeError.System, message: MESSAGES[PaymeError.System] },
      };
    }
  }

  private authorized(header: string | undefined): boolean {
    const key = this.config.get('PAYME_KEY', { infer: true });
    if (!key || !header?.startsWith('Basic ')) return false;
    const expected = Buffer.from('Paycom:' + key);
    const given = Buffer.from(header.slice(6).trim(), 'base64');
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  private dispatch(method: string, p: Params) {
    switch (method) {
      case 'CheckPerformTransaction':
        return this.checkPerform(p);
      case 'CreateTransaction':
        return this.create(p);
      case 'PerformTransaction':
        return this.perform(p);
      case 'CancelTransaction':
        return this.cancel(p);
      case 'CheckTransaction':
        return this.check(p);
      case 'GetStatement':
        return this.statement(p);
      default:
        throw new PaymeRpcError(PaymeError.MethodNotFound, method);
    }
  }

  // --- yordamchilar ---

  private amountOf(p: Params): bigint {
    const a = p.amount;
    if (typeof a !== 'number' || !Number.isSafeInteger(a) || a <= 0) {
      throw new PaymeRpcError(PaymeError.WrongAmount, 'amount');
    }
    return BigInt(a);
  }

  /** account.payment_id bo'yicha PENDING Payme to'lovi va summa mosligi */
  private async payable(p: Params): Promise<Payment> {
    const account = p.account as { payment_id?: unknown } | undefined;
    const paymentId = account?.payment_id;
    if (typeof paymentId !== 'string' || !UUID_RE.test(paymentId)) {
      throw new PaymeRpcError(PaymeError.AccountNotFound, 'payment_id');
    }
    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment || payment.provider !== PaymentProvider.PAYME) {
      throw new PaymeRpcError(PaymeError.AccountNotFound, 'payment_id');
    }
    if (payment.status !== PaymentStatus.PENDING) {
      throw new PaymeRpcError(PaymeError.CannotPerform, 'payment_id');
    }
    if (this.amountOf(p) !== payment.amount) {
      throw new PaymeRpcError(PaymeError.WrongAmount, 'amount');
    }
    return payment;
  }

  private txId(p: Params): string {
    if (typeof p.id !== 'string' || p.id.length === 0 || p.id.length > 64) {
      throw new PaymeRpcError(PaymeError.TransactionNotFound, 'id');
    }
    return p.id;
  }

  private async byTx(txId: string): Promise<Payment> {
    const payment = await this.prisma.payment.findUnique({
      where: { provider_externalId: { provider: PaymentProvider.PAYME, externalId: txId } },
    });
    if (!payment) throw new PaymeRpcError(PaymeError.TransactionNotFound, 'id');
    return payment;
  }

  private expired(payment: Payment): boolean {
    const timeout = this.config.get('PAYME_TX_TIMEOUT_MS', { infer: true });
    return (
      payment.txCreatedAt !== null &&
      this.clock.now().getTime() - payment.txCreatedAt.getTime() > timeout
    );
  }

  /** Muddati o'tgan yaratilgan tranzaksiyani bekor qilish (state 1 → -1, reason 4) */
  private async expire(payment: Payment) {
    await this.prisma.payment.updateMany({
      where: { id: payment.id, providerState: State.Created },
      data: {
        providerState: State.CancelledBeforePerform,
        status: PaymentStatus.CANCELLED,
        cancelledAt: this.clock.now(),
        cancelReason: REASON_TIMEOUT,
      },
    });
  }

  private txView(p: Payment) {
    return {
      create_time: ms(p.txCreatedAt),
      perform_time: ms(p.performedAt),
      cancel_time: ms(p.cancelledAt),
      transaction: p.id,
      state: p.providerState,
      reason: p.cancelReason,
    };
  }

  // --- metodlar ---

  private async checkPerform(p: Params) {
    const payment = await this.payable(p);
    // To'lov boshqa (hali ochiq) Payme tranzaksiyasiga bog'langan
    if (payment.externalId && payment.providerState === State.Created) {
      throw new PaymeRpcError(PaymeError.AccountBusy, 'payment_id');
    }
    const ikpu = this.config.get('PAYME_FISCAL_IKPU', { infer: true });
    const packageCode = this.config.get('PAYME_FISCAL_PACKAGE_CODE', { infer: true });
    return {
      allow: true,
      ...(ikpu &&
        packageCode && {
          detail: {
            receipt_type: 0,
            items: [
              {
                title: "ClubPass hamyonini to'ldirish",
                price: Number(payment.amount),
                count: 1,
                code: ikpu,
                package_code: packageCode,
                vat_percent: 0,
              },
            ],
          },
        }),
    };
  }

  private async create(p: Params) {
    const txId = this.txId(p);
    const time = p.time;
    if (typeof time !== 'number' || !Number.isSafeInteger(time)) {
      throw new PaymeRpcError(PaymeError.InvalidRequest, 'time');
    }

    const existing = await this.prisma.payment.findUnique({
      where: { provider_externalId: { provider: PaymentProvider.PAYME, externalId: txId } },
    });
    if (existing) {
      if (existing.providerState !== State.Created) {
        throw new PaymeRpcError(PaymeError.CannotPerform, 'state');
      }
      if (this.expired(existing)) {
        await this.expire(existing);
        throw new PaymeRpcError(PaymeError.CannotPerform, 'timeout');
      }
      return {
        create_time: ms(existing.txCreatedAt),
        transaction: existing.id,
        state: existing.providerState,
      };
    }

    const payment = await this.payable(p);
    if (payment.externalId) throw new PaymeRpcError(PaymeError.AccountBusy, 'payment_id');
    const now = this.clock.now();
    try {
      const res = await this.prisma.payment.updateMany({
        where: { id: payment.id, externalId: null, status: PaymentStatus.PENDING },
        data: {
          externalId: txId,
          providerState: State.Created,
          providerTime: BigInt(time),
          txCreatedAt: now,
        },
      });
      if (res.count !== 1) throw new PaymeRpcError(PaymeError.AccountBusy, 'payment_id');
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new PaymeRpcError(PaymeError.AccountBusy, 'payment_id');
      }
      throw err;
    }
    return { create_time: now.getTime(), transaction: payment.id, state: State.Created };
  }

  private async perform(p: Params) {
    const payment = await this.byTx(this.txId(p));
    if (payment.providerState === State.Performed) {
      return {
        transaction: payment.id,
        perform_time: ms(payment.performedAt),
        state: State.Performed,
      };
    }
    if (payment.providerState !== State.Created) {
      throw new PaymeRpcError(PaymeError.CannotPerform, 'state');
    }
    if (this.expired(payment)) {
      await this.expire(payment);
      throw new PaymeRpcError(PaymeError.CannotPerform, 'timeout');
    }
    await this.payments.complete(
      payment.id,
      { providerState: State.Performed },
      { providerState: State.Created, externalId: payment.externalId },
    );
    // Parallel so'rov bajargan bo'lishi mumkin — haqiqiy holatni qaytaramiz
    const now = await this.prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    if (now.providerState !== State.Performed) {
      throw new PaymeRpcError(PaymeError.CannotPerform, 'state');
    }
    return { transaction: now.id, perform_time: ms(now.performedAt), state: State.Performed };
  }

  private async cancel(p: Params) {
    const payment = await this.byTx(this.txId(p));
    const reason = typeof p.reason === 'number' && Number.isInteger(p.reason) ? p.reason : null;
    const now = this.clock.now();

    const cancelled = await this.prisma.payment.updateMany({
      where: { id: payment.id, providerState: State.Created, status: PaymentStatus.PENDING },
      data: {
        providerState: State.CancelledBeforePerform,
        status: PaymentStatus.CANCELLED,
        cancelledAt: now,
        cancelReason: reason,
      },
    });
    // Perform shu orada yakunlangan bo'lsa ham, qaytarish shartli va atomik bajariladi.
    if (cancelled.count === 0) {
      try {
        await this.payments.reverse(
          payment.id,
          { providerState: State.CancelledAfterPerform, cancelledAt: now, cancelReason: reason },
          { providerState: State.Performed },
        );
      } catch (err) {
        // Mijoz pulni ishlatib bo'lgan — bekor qilib bo'lmaydi
        if (err instanceof InsufficientFundsException) {
          throw new PaymeRpcError(PaymeError.CannotCancel, 'balance');
        }
        throw err;
      }
    }
    const fresh = await this.prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    return {
      transaction: fresh.id,
      cancel_time: ms(fresh.cancelledAt),
      state: fresh.providerState,
    };
  }

  private async check(p: Params) {
    return this.txView(await this.byTx(this.txId(p)));
  }

  private async statement(p: Params) {
    const { from, to } = p;
    if (
      typeof from !== 'number' ||
      typeof to !== 'number' ||
      !Number.isSafeInteger(from) ||
      !Number.isSafeInteger(to)
    ) {
      throw new PaymeRpcError(PaymeError.InvalidRequest, 'from/to');
    }
    const rows = await this.prisma.payment.findMany({
      where: {
        provider: PaymentProvider.PAYME,
        externalId: { not: null },
        providerTime: { gte: BigInt(from), lte: BigInt(to) },
      },
      orderBy: { providerTime: 'asc' },
    });
    return {
      transactions: rows.map((r) => ({
        id: r.externalId,
        time: Number(r.providerTime),
        amount: Number(r.amount),
        account: { payment_id: r.id },
        ...this.txView(r),
        receivers: null,
      })),
    };
  }
}
