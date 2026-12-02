import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  LedgerType,
  PaymentProvider,
  PaymentStatus,
  type Payment,
  type Prisma,
} from '@prisma/client';
import type { OnlineProvider } from '@clubpass/shared';
import type { Env } from '../config/env';
import { ClockService } from '../infra/infra.module';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { WalletService, type Tx } from '../wallet/wallet.service';

/** Mini App'ga ko'rinadigan to'lov */
export function paymentDto(p: Payment) {
  return {
    id: p.id,
    provider: p.provider,
    amount: p.amount,
    status: p.status,
    createdAt: p.createdAt,
    performedAt: p.performedAt,
  };
}

/** Tiyin → Click summasi ("5000.00" so'm) */
export function tiyinToSumDecimal(tiyin: bigint): string {
  return (tiyin / 100n).toString() + '.' + (tiyin % 100n).toString().padStart(2, '0');
}

/**
 * Onlayn to'ldirish yadrosi (Click/Payme uchun umumiy). To'lov avval PENDING holatda yaratiladi,
 * provayder tasdiqlaganda `complete()` hamyonga TOPUP yozadi — `payment:<id>` idempotentlik kaliti
 * bilan, ya'ni takroriy callback balansni ikki marta oshirmaydi.
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly wallets: WalletService,
    private readonly clock: ClockService,
    private readonly notifications: NotificationsService,
  ) {}

  enabledProviders(): OnlineProvider[] {
    const c = this.config;
    const list: OnlineProvider[] = [];
    if (
      c.get('CLICK_SERVICE_ID', { infer: true }) &&
      c.get('CLICK_MERCHANT_ID', { infer: true }) &&
      c.get('CLICK_SECRET_KEY', { infer: true })
    ) {
      list.push('CLICK');
    }
    if (c.get('PAYME_MERCHANT_ID', { infer: true }) && c.get('PAYME_KEY', { infer: true })) {
      list.push('PAYME');
    }
    return list;
  }

  limits() {
    return {
      min: this.config.get('PAYMENT_MIN_TIYIN', { infer: true }),
      max: this.config.get('PAYMENT_MAX_TIYIN', { infer: true }),
    };
  }

  /** Mijoz to'lov boshlaydi: PENDING yozuv va provayder sahifasi havolasi. */
  async create(userId: string, provider: OnlineProvider, amount: bigint) {
    if (!this.enabledProviders().includes(provider)) {
      throw new ServiceUnavailableException("Bu to'lov usuli hozircha ulanmagan");
    }
    const { min, max } = this.limits();
    if (amount < min || amount > max) {
      throw new BadRequestException('Summa ruxsat etilgan chegaradan tashqarida');
    }
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.phone) {
      throw new ConflictException('Avval telefon raqamingizni ulashing');
    }
    const payment = await this.prisma.payment.create({
      data: { userId, provider, amount, status: PaymentStatus.PENDING },
    });
    return { payment: paymentDto(payment), checkoutUrl: this.checkoutUrl(payment) };
  }

  async listForUser(userId: string, limit: number) {
    const rows = await this.prisma.payment.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(paymentDto);
  }

  async getForUser(userId: string, paymentId: string) {
    const p = await this.prisma.payment.findFirst({ where: { id: paymentId, userId } });
    if (!p) throw new NotFoundException("To'lov topilmadi");
    return paymentDto(p);
  }

  private returnUrl(): string {
    return (
      this.config.get('PAYMENT_RETURN_URL', { infer: true }) ??
      `https://t.me/${this.config.get('TELEGRAM_BOT_USERNAME', { infer: true })}/${this.config.get('TELEGRAM_MINIAPP_NAME', { infer: true })}?startapp=wallet`
    );
  }

  checkoutUrl(p: Payment): string {
    if (p.provider === PaymentProvider.PAYME) {
      const base = this.config.get('PAYME_TEST_MODE', { infer: true })
        ? 'https://checkout.test.paycom.uz'
        : 'https://checkout.paycom.uz';
      const params = [
        'm=' + this.config.get('PAYME_MERCHANT_ID', { infer: true }),
        'ac.payment_id=' + p.id,
        'a=' + p.amount.toString(),
        'c=' + this.returnUrl(),
        'l=uz',
      ].join(';');
      return base + '/' + Buffer.from(params).toString('base64');
    }
    if (p.provider === PaymentProvider.CLICK) {
      const q = new URLSearchParams({
        service_id: this.config.get('CLICK_SERVICE_ID', { infer: true })!,
        merchant_id: this.config.get('CLICK_MERCHANT_ID', { infer: true })!,
        amount: tiyinToSumDecimal(p.amount),
        transaction_param: p.id,
        return_url: this.returnUrl(),
      });
      return 'https://my.click.uz/services/pay?' + q.toString();
    }
    throw new Error('checkoutUrl: onlayn provayder emas');
  }

  /**
   * Provayder tasdiqladi: PENDING → COMPLETED va hamyonga TOPUP (bitta tranzaksiyada).
   * `extra` — provayderga xos maydonlar (Payme holati, vaqtlar). Holat allaqachon o'zgargan
   * bo'lsa — false (hamyonga hech narsa yozilmaydi).
   */
  async complete(
    paymentId: string,
    extra: Prisma.PaymentUpdateManyMutationInput,
    where: Prisma.PaymentWhereInput = {},
  ): Promise<boolean> {
    const now = this.clock.now();
    const done = await this.prisma.$transaction(
      async (tx) => {
        const res = await tx.payment.updateMany({
          where: { id: paymentId, status: PaymentStatus.PENDING, ...where },
          data: { status: PaymentStatus.COMPLETED, performedAt: now, ...extra },
        });
        if (res.count !== 1) return null;
        const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
        await this.credit(tx, p);
        return p;
      },
      { maxWait: 10_000, timeout: 15_000 },
    );
    if (done) void this.notifications.topup(done.userId, done.amount, done.provider);
    return done !== null;
  }

  private async credit(tx: Tx, p: Payment) {
    const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId: p.userId } });
    await this.wallets.credit(
      {
        walletId: wallet.id,
        amount: p.amount,
        type: LedgerType.TOPUP,
        refId: p.id,
        idempotencyKey: 'payment:' + p.id,
      },
      tx,
    );
  }

  /**
   * Bajarilgan to'ldirishni bekor qilish (Payme CancelTransaction, state 2 → -2): pul
   * hamyondan qaytarib olinadi. Balans yetmasa — InsufficientFundsException (bekor qilinmaydi).
   */
  async reverse(
    paymentId: string,
    extra: Prisma.PaymentUpdateManyMutationInput,
    where: Prisma.PaymentWhereInput = {},
  ): Promise<boolean> {
    return this.prisma.$transaction(
      async (tx) => {
        const res = await tx.payment.updateMany({
          where: { id: paymentId, status: PaymentStatus.COMPLETED, ...where },
          data: { status: PaymentStatus.CANCELLED, ...extra },
        });
        if (res.count !== 1) return false;
        const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
        const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId: p.userId } });
        await this.wallets.debit(
          {
            walletId: wallet.id,
            amount: p.amount,
            type: LedgerType.TOPUP_REVERSAL,
            refId: p.id,
            idempotencyKey: 'payment-reversal:' + p.id,
          },
          tx,
        );
        return true;
      },
      { maxWait: 10_000, timeout: 15_000 },
    );
  }
}
