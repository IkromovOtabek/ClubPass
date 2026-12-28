import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  LedgerType,
  PaymentProvider,
  PaymentStatus,
  SessionStatus,
  WalletHoldStatus,
  type Payment,
} from '@prisma/client';
import {
  discountTiersSchema,
  glavniyCustomerSchema,
  glavniyPollResultSchema,
  glavniyTopupResultSchema,
  POLL_WAIT_MS,
  qrTokenSchema,
  SessionEndReason,
  type GlavniyCommand,
  type GlavniyCommandResult,
  type QrTokenPayload,
} from '@clubpass/shared';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { ShiftsService } from '../cash/shifts.service';
import type { Env } from '../config/env';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { QrTokenService } from '../sessions/qr-token.service';
import { SessionsService } from '../sessions/sessions.service';
import { WalletService } from '../wallet/wallet.service';
import { CloudError, CloudLinkService } from './cloud-link.service';

const RETRY_MS = 5_000;
const QR_TIMEOUT_MS = 5_000;
/** Start/yakun javobidan oldin yozuv bulutga yetib borishini shuncha kutamiz */
const SYNC_WAIT_MS = 4_000;

/**
 * Glavniy tomoni: bulutga ochiq so'rov ushlab turadi, buyruqlarni navbat bilan bajaradi, QR oladi va
 * kassadagi naqd to'ldirishni mijozning bulutdagi hamyoniga o'tkazadi.
 */
@Injectable()
export class CloudRelayService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CloudRelayService.name);
  private readonly abort = new AbortController();
  private results: GlavniyCommandResult[] = [];
  private miniAppUrl?: string;
  private loop?: Promise<void>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly link: CloudLinkService,
    private readonly sessions: SessionsService,
    private readonly wallets: WalletService,
    private readonly shifts: ShiftsService,
    private readonly qr: QrTokenService,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onModuleInit(): void {
    if (!this.enabled) return;
    this.qr.remote = (pcId) => this.issueQr(pcId);
    if (this.config.get('BILLING_WORKER_ENABLED', { infer: true })) this.start();
  }

  async onModuleDestroy(): Promise<void> {
    this.abort.abort();
    await this.loop;
  }

  get enabled(): boolean {
    return this.config.get('OFFLINE_MODE', { infer: true });
  }

  start(): void {
    this.qr.remote ??= (pcId) => this.issueQr(pcId);
    this.loop ??= this.run();
  }

  private get stopped(): boolean {
    return this.abort.signal.aborted;
  }

  private async run(): Promise<void> {
    while (!this.stopped) {
      try {
        await this.cycle();
      } catch (e) {
        if (this.stopped) return;
        if (this.link.online) this.logger.warn('Bulut bilan aloqa uzildi: ' + (e as Error).message);
        this.link.online = false;
        await this.sleep(RETRY_MS);
      }
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const t = setTimeout(resolve, ms);
      this.abort.signal.addEventListener('abort', () => (clearTimeout(t), resolve()), {
        once: true,
      });
    });
  }

  private async cycle(): Promise<void> {
    const link = await this.prisma.cloudLink.findUnique({ where: { id: 1 } });
    if (!link || link.revokedAt) throw new CloudError(0, "bog'lanmagan");
    const club = await this.prisma.club.findUniqueOrThrow({
      where: { id: link.clubId },
      select: { discountTiers: true, cashbackBps: true },
    });
    const tiers = discountTiersSchema.nullable().safeParse(club.discountTiers);
    // Birinchi so'rov natijasi kutib turmasin: aloqa borligi darhol bilinsin
    const first = !this.link.online;
    const sent = this.results;
    const res = await this.link.request(
      '/glavniy/poll' + (first ? '?wait=0' : ''),
      {
        results: sent,
        club: { discountTiers: tiers.success ? tiers.data : null, cashbackBps: club.cashbackBps },
      },
      glavniyPollResultSchema,
      { timeoutMs: POLL_WAIT_MS + 15_000, signal: this.abort.signal },
    );
    this.results = this.results.slice(sent.length);
    this.miniAppUrl = res.miniAppUrl;
    if (first) {
      this.link.online = true;
      this.logger.log('Bulut bilan aloqa bor: QR va hamyon ishlaydi');
      void this.sessions.rotateIdleQr().catch((e) => this.logger.warn('QR: ' + String(e)));
      void this.link.sync();
      void this.resendTopups().catch((e) => this.logger.error("To'ldirish: " + String(e)));
    }
    // Ketma-ket: `check` kelganda undan oldingi `start` albatta tugagan bo'ladi
    const done: GlavniyCommandResult[] = [];
    for (const c of res.commands) done.push(await this.execute(c));
    this.results.push(...done);
  }

  private async execute(c: GlavniyCommand): Promise<GlavniyCommandResult> {
    try {
      switch (c.type) {
        case 'start':
          await this.startSession(c);
          await this.flush();
          return { id: c.id, ok: true };
        case 'end': {
          const s = await this.prisma.session.findUnique({ where: { id: c.sessionId } });
          if (!s) return { id: c.id, ok: false, status: 404, message: 'Sessiya topilmadi' };
          await this.sessions.end(s.id, SessionEndReason.UserRequest);
          await this.flush();
          return { id: c.id, ok: true };
        }
        case 'check':
          return {
            id: c.id,
            ok: (await this.prisma.session.count({ where: { id: c.sessionId } })) > 0,
          };
        case 'qr':
          void this.sessions.reissueQr(c.pcId);
          return { id: c.id, ok: true };
      }
    } catch (e) {
      const status = e instanceof HttpException ? e.getStatus() : 500;
      if (status >= 500) this.logger.error(`Buyruq ${c.type} bajarilmadi: ` + String(e));
      const message = e instanceof HttpException ? e.message : 'Klub serverida xato';
      return { id: c.id, ok: false, status, message: message.slice(0, 500) };
    }
  }

  private async flush(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      this.link.sync(),
      new Promise((r) => (timer = setTimeout(r, SYNC_WAIT_MS))),
    ]);
    clearTimeout(timer);
  }

  /** Mijozning shu sessiyaga ajratilgan cho'ntagini ochadi, keyin odatdagi hamyon sessiyasi. */
  private async startSession(c: Extract<GlavniyCommand, { type: 'start' }>): Promise<void> {
    if (await this.prisma.session.count({ where: { id: c.sessionId } })) return;
    const pc = await this.prisma.pc.findFirst({
      where: { id: c.pcId, archivedAt: null },
      select: { clubId: true },
    });
    if (!pc) throw new ConflictException('Kompyuter topilmadi');
    await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.upsert({
        where: { id: c.user.id },
        create: { id: c.user.id, firstName: c.user.firstName },
        update: {},
      });
      const wallet = await tx.wallet.upsert({
        where: { userId: user.id },
        create: { userId: user.id },
        update: {},
      });
      const left = await this.wallets.lock(tx, wallet.id);
      const active = await tx.session.count({
        where: { userId: user.id, status: SessionStatus.ACTIVE },
      });
      if (active) throw new ConflictException('Sizda allaqachon faol sessiya bor');
      const op = {
        walletId: wallet.id,
        clubId: pc.clubId,
        type: LedgerType.HOLD,
        refId: c.sessionId,
      };
      // Oldingi sessiyadan qolgani mijozga bulutda allaqachon qaytgan
      await this.wallets.applySplit(
        { ...op, idempotencyKey: `hold:${c.sessionId}:reset` },
        { main: -left.balance, bonus: -left.bonusBalance },
        tx,
      );
      await tx.walletHold.updateMany({
        where: { userId: user.id, status: { not: WalletHoldStatus.SETTLED } },
        data: { status: WalletHoldStatus.SETTLED, settledAt: this.clock.now() },
      });
      await tx.walletHold.create({
        data: {
          id: c.sessionId,
          clubId: pc.clubId,
          walletId: wallet.id,
          userId: user.id,
          pcId: c.pcId,
          status: WalletHoldStatus.ACTIVE,
          main: BigInt(c.main),
          bonus: BigInt(c.bonus),
          pricePerMinute: 0n,
        },
      });
      await this.wallets.applySplit(
        { ...op, idempotencyKey: `hold:${c.sessionId}:1` },
        { main: BigInt(c.main), bonus: BigInt(c.bonus) },
        tx,
      );
    });
    await this.sessions.startWallet(c.user.id, c.pcId, {
      sessionId: c.sessionId,
      packageId: c.packageId ?? undefined,
      discountPct: c.discountPct,
    });
  }

  // ---------------------------------------------------------------- QR

  private async issueQr(pcId: string): Promise<QrTokenPayload | null> {
    if (!this.link.online) return null;
    const asked = Date.now();
    try {
      const { ttlSec, ...token } = await this.link.request(
        '/glavniy/qr',
        { pcId },
        qrTokenSchema.extend({ ttlSec: z.number().positive() }),
        { timeoutMs: QR_TIMEOUT_MS },
      );
      // Bulut va klub soati farq qilishi mumkin: muddat klub soatida
      const left = ttlSec * 1000 - (Date.now() - asked);
      return { ...token, expiresAt: new Date(this.clock.now().getTime() + left).toISOString() };
    } catch (e) {
      this.logger.warn('QR olinmadi: ' + (e as Error).message);
      return null;
    }
  }

  // ---------------------------------------------------------------- Kassa: mijoz hamyoni

  consentUrl(clubId: string): string {
    if (!this.miniAppUrl) throw this.noInternet();
    return `${this.miniAppUrl}?startapp=club_${clubId}`;
  }

  async searchCustomers(q: string) {
    return this.cloud('/glavniy/customers', { q }, z.array(glavniyCustomerSchema));
  }

  private noInternet() {
    return new ServiceUnavailableException({
      code: 'CLOUD_OFFLINE',
      message: "Internet yo'q — mijoz hamyoni bilan ishlab bo'lmaydi",
    });
  }

  private async cloud<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T> {
    if (!this.link.online) throw this.noInternet();
    try {
      return await this.link.request(path, body, schema, { timeoutMs: 15_000 });
    } catch (e) {
      if (!(e instanceof CloudError) || !this.refused(e)) throw this.noInternet();
      throw new HttpException({ code: e.body.code, message: e.message }, e.status);
    }
  }

  /** Bulut aniq rad etdi (aks holda natija noma'lum — qayta yuboriladi) */
  private refused(e: CloudError): boolean {
    return e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status);
  }

  /**
   * Naqd pul shu yerdagi smenaga yoziladi, so'ng bulutdagi hamyonga o'tadi (`performedAt` — o'tgan payt).
   * Internet shu orada uzilsa yozuv qoladi va aloqa tiklanganda o'zi yuboriladi: bulut `requestId`
   * bo'yicha bir marta qo'shadi.
   */
  async topup(clubId: string, userId: string, staffId: string, amount: bigint, requestId: string) {
    const key = { provider: PaymentProvider.CASH, externalId: requestId };
    const payment = await this.prisma.$transaction(async (tx) => {
      const shift = await this.shifts.lockOpen(tx, clubId);
      const existing = await tx.payment.findUnique({ where: { provider_externalId: key } });
      if (existing) {
        if (
          existing.userId !== userId ||
          existing.amount !== amount ||
          existing.clubId !== clubId
        ) {
          throw new ConflictException('So‘rov ID boshqa amal uchun ishlatilgan');
        }
        if (existing.status !== PaymentStatus.CANCELLED) return existing;
      }
      if (!this.link.online) throw this.noInternet();
      await tx.user.createMany({ data: { id: userId }, skipDuplicates: true });
      const data = { status: PaymentStatus.COMPLETED, shiftId: shift.id, createdById: staffId };
      return existing
        ? tx.payment.update({ where: { id: existing.id }, data: { ...data, cancelledAt: null } })
        : tx.payment.create({ data: { ...key, ...data, userId, amount, clubId } });
    });
    const customer = await this.deliverTopup(payment);
    return {
      paymentId: payment.id,
      amount: payment.amount,
      shiftId: payment.shiftId,
      createdAt: payment.createdAt,
      customer,
    };
  }

  private async deliverTopup(p: Payment) {
    try {
      const { customer } = await this.link.request(
        '/glavniy/topup',
        {
          userId: p.userId,
          staffId: p.createdById,
          shiftId: p.shiftId,
          amount: p.amount.toString(),
          requestId: p.externalId,
        },
        glavniyTopupResultSchema,
        { timeoutMs: 15_000 },
      );
      await this.prisma.$transaction([
        this.prisma.payment.updateMany({
          where: { id: p.id, performedAt: null },
          data: { performedAt: this.clock.now() },
        }),
        this.prisma.user.updateMany({
          where: { id: p.userId, firstName: null },
          data: { firstName: customer.firstName },
        }),
      ]);
      return customer;
    } catch (e) {
      if (!(e instanceof CloudError)) throw e;
      if (this.refused(e)) {
        await this.prisma.payment.updateMany({
          where: { id: p.id, performedAt: null },
          data: { status: PaymentStatus.CANCELLED, cancelledAt: this.clock.now() },
        });
        throw new HttpException({ code: e.body.code, message: e.message }, e.status);
      }
      throw new HttpException(
        {
          code: 'TOPUP_QUEUED',
          message:
            "Internet uzildi. To'ldirish saqlandi va internet kelishi bilan hamyonga o'zi tushadi. Pulni qaytarmang",
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  /** Yuborilmay qolgan to'ldirishlar */
  async resendTopups(): Promise<void> {
    const waiting = await this.prisma.payment.findMany({
      where: {
        provider: PaymentProvider.CASH,
        status: PaymentStatus.COMPLETED,
        performedAt: null,
        shiftId: { not: null },
      },
      orderBy: { createdAt: 'asc' },
    });
    for (const p of waiting) {
      try {
        await this.deliverTopup(p);
      } catch (e) {
        if (!(e instanceof HttpException) || e.getStatus() >= 500) return;
        // Pul kassada, hamyonga tushmadi: smena kutilgan summasi kamaydi — egasi jurnalda ko'radi
        this.logger.error(`To'ldirish ${p.id} rad etildi: ${e.message}`);
        await this.audit.record({
          clubId: p.clubId,
          actorId: p.createdById,
          action: 'customers.topupRejected',
          targetType: 'payment',
          targetId: p.id,
          reason: e.message,
          data: { amount: p.amount.toString() },
        });
      }
    }
  }
}
