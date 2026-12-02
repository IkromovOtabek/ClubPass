import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentProvider, PaymentStatus, Prisma, type Payment } from '@prisma/client';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Env } from '../config/env';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from './payments.service';

/** Click SHOP API xato kodlari */
export const ClickError = {
  Success: 0,
  SignFailed: -1,
  BadAmount: -2,
  ActionNotFound: -3,
  AlreadyPaid: -4,
  OrderNotFound: -5,
  TransactionNotFound: -6,
  UpdateFailed: -7,
  BadRequest: -8,
  Cancelled: -9,
} as const;

const NOTES: Record<number, string> = {
  0: 'Success',
  [-1]: 'SIGN CHECK FAILED!',
  [-2]: 'Incorrect parameter amount',
  [-3]: 'Action not found',
  [-4]: 'Already paid',
  [-5]: 'User does not exist',
  [-6]: 'Transaction does not exist',
  [-7]: 'Failed to update user',
  [-8]: 'Error in request from click',
  [-9]: 'Transaction cancelled',
};

export interface ClickRequest {
  click_trans_id?: string;
  service_id?: string;
  click_paydoc_id?: string;
  merchant_trans_id?: string;
  merchant_prepare_id?: string;
  amount?: string;
  action?: string;
  error?: string;
  error_note?: string;
  sign_time?: string;
  sign_string?: string;
}

/** "5000" yoki "5000.5" yoki "5000.00" so'm → tiyin; noto'g'ri bo'lsa null */
export function clickAmountToTiyin(amount: string | undefined): bigint | null {
  const m = /^(\d{1,14})(?:\.(\d{1,2}))?$/.exec((amount ?? '').trim());
  if (!m) return null;
  return BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0');
}

export function clickSign(secret: string, r: ClickRequest, withPrepareId: boolean): string {
  const parts = [
    r.click_trans_id,
    r.service_id,
    secret,
    r.merchant_trans_id,
    ...(withPrepareId ? [r.merchant_prepare_id] : []),
    r.amount,
    r.action,
    r.sign_time,
  ];
  return createHash('md5')
    .update(parts.map((p) => p ?? '').join(''))
    .digest('hex');
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Click SHOP API: prepare (action=0) va complete (action=1). Javob doim HTTP 200 va JSON;
 * xatolar `error` kodi bilan. merchant_trans_id — bizning Payment.id, merchant_prepare_id —
 * Payment.seq. Har bir so'rov MD5 imzosi bilan tekshiriladi.
 */
@Injectable()
export class ClickService {
  private readonly logger = new Logger(ClickService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly payments: PaymentsService,
    private readonly clock: ClockService,
  ) {}

  private reply(r: ClickRequest, error: number, extra: Record<string, unknown> = {}) {
    return {
      click_trans_id: r.click_trans_id ? Number(r.click_trans_id) : null,
      merchant_trans_id: r.merchant_trans_id ?? null,
      ...extra,
      error,
      error_note: NOTES[error] ?? 'Error',
    };
  }

  /** Umumiy tekshiruvlar: kalit, imzo, service_id, to'lov va summa */
  private async validate(
    r: ClickRequest,
    action: '0' | '1',
  ): Promise<{ error: number; payment: null } | { error: null; payment: Payment }> {
    const secret = this.config.get('CLICK_SECRET_KEY', { infer: true });
    const serviceId = this.config.get('CLICK_SERVICE_ID', { infer: true });
    if (!secret || !serviceId) return { error: ClickError.BadRequest, payment: null };
    if (!r.click_trans_id || !r.merchant_trans_id || !r.sign_string || !r.sign_time) {
      return { error: ClickError.BadRequest, payment: null };
    }
    const expected = Buffer.from(clickSign(secret, r, action === '1'));
    const given = Buffer.from(r.sign_string.toLowerCase());
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
      return { error: ClickError.SignFailed, payment: null };
    }
    if (r.action !== action) return { error: ClickError.ActionNotFound, payment: null };
    if (r.service_id !== serviceId) return { error: ClickError.BadRequest, payment: null };
    if (!UUID_RE.test(r.merchant_trans_id))
      return { error: ClickError.OrderNotFound, payment: null };
    const payment = await this.prisma.payment.findUnique({ where: { id: r.merchant_trans_id } });
    if (!payment || payment.provider !== PaymentProvider.CLICK) {
      return { error: ClickError.OrderNotFound, payment: null };
    }
    const amount = clickAmountToTiyin(r.amount);
    if (amount === null || amount !== payment.amount)
      return { error: ClickError.BadAmount, payment: null };
    return { error: null, payment };
  }

  async prepare(r: ClickRequest) {
    const v = await this.validate(r, '0');
    if (v.error !== null) return this.reply(r, v.error);
    const { payment } = v;
    if (payment.status === PaymentStatus.COMPLETED) return this.reply(r, ClickError.AlreadyPaid);
    if (payment.status !== PaymentStatus.PENDING) return this.reply(r, ClickError.Cancelled);
    if (payment.externalId && payment.externalId !== r.click_trans_id) {
      // To'lov boshqa Click tranzaksiyasiga bog'langan
      return this.reply(r, ClickError.AlreadyPaid);
    }
    if (!payment.externalId) {
      try {
        const res = await this.prisma.payment.updateMany({
          where: { id: payment.id, externalId: null, status: PaymentStatus.PENDING },
          data: { externalId: r.click_trans_id, txCreatedAt: this.clock.now() },
        });
        if (res.count !== 1) return this.reply(r, ClickError.AlreadyPaid);
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          return this.reply(r, ClickError.AlreadyPaid);
        }
        throw err;
      }
    }
    return this.reply(r, ClickError.Success, { merchant_prepare_id: payment.seq });
  }

  async complete(r: ClickRequest) {
    const v = await this.validate(r, '1');
    if (v.error !== null) return this.reply(r, v.error);
    const { payment } = v;
    if (String(payment.seq) !== r.merchant_prepare_id || payment.externalId !== r.click_trans_id) {
      return this.reply(r, ClickError.TransactionNotFound);
    }
    const confirm = { merchant_confirm_id: payment.seq };
    if (payment.status === PaymentStatus.COMPLETED)
      return this.reply(r, ClickError.AlreadyPaid, confirm);
    if (payment.status !== PaymentStatus.PENDING)
      return this.reply(r, ClickError.Cancelled, confirm);

    // Click to'lovni amalga oshira olmadi — buyurtmani bekor qilamiz
    if (Number(r.error ?? 0) < 0) {
      await this.prisma.payment.updateMany({
        where: { id: payment.id, status: PaymentStatus.PENDING },
        data: { status: PaymentStatus.CANCELLED, cancelledAt: this.clock.now() },
      });
      this.logger.log(`Click to'lovi bekor: ${payment.id} (${r.error} ${r.error_note ?? ''})`);
      return this.reply(r, ClickError.Cancelled, confirm);
    }

    const ok = await this.payments.complete(payment.id, {}, { externalId: r.click_trans_id });
    if (!ok) {
      const now = await this.prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
      return this.reply(
        r,
        now.status === PaymentStatus.COMPLETED ? ClickError.AlreadyPaid : ClickError.Cancelled,
        confirm,
      );
    }
    return this.reply(r, ClickError.Success, confirm);
  }
}
