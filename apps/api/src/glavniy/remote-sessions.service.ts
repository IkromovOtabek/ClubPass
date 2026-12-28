import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  LedgerType,
  Prisma,
  SessionStatus,
  WalletHoldStatus,
  type WalletHold,
} from '@prisma/client';
import {
  HOLD_EXPIRE_HOURS,
  HOLD_MINUTES,
  HOLD_REFILL_MINUTES,
  POLL_WAIT_MS,
  type GlavniyCommand,
  type GlavniyCommandResult,
  type GlavniyPollInput,
  type HoldState,
} from '@clubpass/shared';
import type { Env } from '../config/env';
import { ClockService } from '../infra/infra.module';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { holdSpent, holdStateOf } from '../wallet/hold-state';
import { InsufficientFundsException, WalletService } from '../wallet/wallet.service';

const START_TIMEOUT_MS = 15_000;
const END_TIMEOUT_MS = 12_000;
const CHECK_TIMEOUT_MS = 60_000;
/** So'rovlar orasidagi tanaffus shundan oshsa — aloqa yo'q */
const OFFLINE_AFTER_MS = 15_000;
const EXPIRE_EVERY_MS = 3600_000;

type Tx = Prisma.TransactionClient;
type NewCommand = GlavniyCommand extends infer C
  ? C extends { id: string }
    ? Omit<C, 'id'>
    : never
  : never;
interface Channel {
  queue: GlavniyCommand[];
  /** Hozir kutib turgan so'rov: javobni shu orqali uyg'otamiz */
  waiter?: { wake: () => void };
  seenAt: number;
}
export interface HoldOutcome {
  settled: string[];
  delivered: string[];
}

const OPEN = { not: WalletHoldStatus.SETTLED };
const min = (a: bigint, b: bigint) => (a < b ? a : b);

/**
 * Bulut tomoni: glavniy klubdagi hamyon sessiyalari. Hamyon bulutda, billing glavniyda — orada pul
 * oldindan ushlanadi: internet uzilsa ham glavniy faqat ushlangan summagacha sarflaydi, qolgani qaytadi.
 * Buyruqlar glavniy ochiq ushlab turadigan so'rov (long poll) orqali boradi; bitta API instansiyasi uchun.
 */
@Injectable()
export class RemoteSessionsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RemoteSessionsService.name);
  private readonly channels = new Map<string, Channel>();
  private readonly pending = new Map<
    string,
    { clubId: string; done: (r: GlavniyCommandResult) => void }
  >();
  /** Taqdiri hal qilinayotgan sessiyalar: `check` ikki marta yuborilmasin */
  private readonly inFlight = new Set<string>();
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly wallets: WalletService,
    private readonly clock: ClockService,
    private readonly loyalty: LoyaltyService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onModuleInit(): void {
    if (this.config.get('OFFLINE_MODE', { infer: true })) return;
    if (!this.config.get('BILLING_WORKER_ENABLED', { infer: true })) return;
    this.timer = setInterval(
      () => void this.expire().catch((e) => this.logger.error('Eski ushlashlar: ' + String(e))),
      EXPIRE_EVERY_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    for (const c of this.channels.values()) c.waiter?.wake();
  }

  // ---------------------------------------------------------------- Aloqa

  isOnline(clubId: string): boolean {
    const c = this.channels.get(clubId);
    return !!c && (!!c.waiter || Date.now() - c.seenAt < OFFLINE_AFTER_MS);
  }

  /** Glavniyning navbatdagi so'rovi: oldingi buyruqlar natijasini oladi, yangi buyruq chiqquncha kutadi. */
  async poll(
    clubId: string,
    input: GlavniyPollInput,
    onClose: (fn: () => void) => void,
    waitMs = POLL_WAIT_MS,
  ): Promise<GlavniyCommand[]> {
    for (const r of input.results) {
      const p = this.pending.get(r.id);
      if (p?.clubId === clubId) p.done(r);
    }
    const club = await this.prisma.club.findUniqueOrThrow({
      where: { id: clubId },
      select: { discountTiers: true, cashbackBps: true },
    });
    const { discountTiers, cashbackBps } = input.club;
    if (
      club.cashbackBps !== cashbackBps ||
      JSON.stringify(club.discountTiers) !== JSON.stringify(discountTiers)
    ) {
      await this.prisma.club.update({
        where: { id: clubId },
        data: { cashbackBps, discountTiers: discountTiers ?? Prisma.DbNull },
      });
    }
    await this.reconcile(clubId);

    const c = this.channel(clubId);
    c.seenAt = Date.now();
    // Yangi so'rov eskisini (uzilib qolgan ulanish) almashtiradi
    c.waiter?.wake();
    let closed = false;
    const me = { wake: () => {} };
    c.waiter = me;
    if (c.queue.length === 0) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, waitMs);
        me.wake = () => {
          clearTimeout(t);
          resolve();
        };
        onClose(() => {
          closed = true;
          me.wake();
        });
      });
    }
    if (c.waiter !== me) return [];
    c.waiter = undefined;
    if (closed) return [];
    c.seenAt = Date.now();
    return c.queue.splice(0);
  }

  private channel(clubId: string): Channel {
    let c = this.channels.get(clubId);
    if (!c) this.channels.set(clubId, (c = { queue: [], seenAt: 0 }));
    return c;
  }

  /** `delivered: false` — glavniy buyruqni olmagan, demak bajarilmagani aniq. */
  private send(
    clubId: string,
    command: NewCommand,
    timeoutMs: number,
  ): Promise<{ result: GlavniyCommandResult | null; delivered: boolean }> {
    const id = randomUUID();
    const c = this.channel(clubId);
    return new Promise((resolve) => {
      const finish = (result: GlavniyCommandResult | null, delivered: boolean) => {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve({ result, delivered });
      };
      const timer = setTimeout(() => {
        const queued = c.queue.findIndex((x) => x.id === id);
        if (queued >= 0) c.queue.splice(queued, 1);
        finish(null, queued < 0);
      }, timeoutMs);
      timer.unref();
      this.pending.set(id, { clubId, done: (r) => finish(r, true) });
      c.queue.push({ ...command, id } as GlavniyCommand);
      c.waiter?.wake();
    });
  }

  /** QR skanerlandi: ekranga yangisi chiqsin */
  refreshQr(clubId: string, pcId: string): void {
    if (this.isOnline(clubId)) void this.send(clubId, { type: 'qr', pcId }, OFFLINE_AFTER_MS);
  }

  // ---------------------------------------------------------------- Sessiya

  openHold(userId: string): Promise<WalletHold | null> {
    return this.prisma.walletHold.findFirst({ where: { userId, status: OPEN } });
  }

  /** Pulni ushlaydi va glavniyga sessiyani ochtiradi. Ochilmasa — pul darhol qaytadi. */
  async start(input: {
    clubId: string;
    pcId: string;
    walletId: string;
    user: { id: string; firstName: string | null };
    packageId: string | null;
    packagePrice: bigint;
    pricePerMinute: bigint;
    discountPct: number;
    minRequired: bigint;
  }): Promise<string> {
    const { clubId, pcId, walletId, user, pricePerMinute } = input;
    if (!this.isOnline(clubId)) throw this.noConnection();
    const id = randomUUID();
    this.inFlight.add(id);
    try {
      const hold = await this.prisma.$transaction(async (tx) => {
        const w = await this.wallets.lock(tx, walletId);
        const [active, held] = await Promise.all([
          tx.session.count({ where: { userId: user.id, status: SessionStatus.ACTIVE } }),
          tx.walletHold.count({ where: { userId: user.id, status: OPEN } }),
        ]);
        if (active || held) throw new ConflictException('Sizda allaqachon faol sessiya bor');
        if (w.balance + w.bonusBalance < input.minRequired) throw new InsufficientFundsException();
        const want = input.packagePrice + pricePerMinute * BigInt(HOLD_MINUTES);
        const bonus = min(w.bonusBalance, want);
        const main = min(w.balance, want - bonus);
        const created = await tx.walletHold.create({
          data: { id, clubId, walletId, userId: user.id, pcId, main, bonus, pricePerMinute },
        });
        await this.wallets.applySplit(
          { walletId, clubId, type: LedgerType.HOLD, refId: id, idempotencyKey: `hold:${id}:1` },
          { main: -main, bonus: -bonus },
          tx,
        );
        return created;
      });
      const { result, delivered } = await this.send(
        clubId,
        {
          type: 'start',
          sessionId: id,
          pcId,
          packageId: input.packageId,
          user,
          discountPct: input.discountPct,
          main: hold.main.toString(),
          bonus: hold.bonus.toString(),
        },
        START_TIMEOUT_MS,
      );
      if (result?.ok) {
        await this.activate(id);
        return id;
      }
      if (result || !delivered) {
        await this.release(id);
        if (!result) throw this.noConnection();
        throw new HttpException(
          { statusCode: result.status ?? 409, message: result.message ?? 'Sessiya ochilmadi' },
          result.status ?? 409,
        );
      }
      // Buyruq ketdi, javob kelmadi: keyingi aloqada `check` hal qiladi
      throw new ServiceUnavailableException(
        "Klub bilan aloqa uzildi. Kompyuter ochilgan bo'lsa o'ynayvering, ochilmagan bo'lsa pul o'zi qaytadi",
      );
    } finally {
      this.inFlight.delete(id);
    }
  }

  /** Mijoz telefondan yakunlaydi — sessiyani glavniy yopadi. */
  async end(hold: WalletHold): Promise<void> {
    const { result } = this.isOnline(hold.clubId)
      ? await this.send(hold.clubId, { type: 'end', sessionId: hold.id }, END_TIMEOUT_MS)
      : { result: null };
    if (!result) {
      throw new ServiceUnavailableException(
        "Klub bilan aloqa yo'q. Sessiyani kompyuterning o'zidan yakunlang",
      );
    }
    if (!result.ok) {
      throw new HttpException(
        { statusCode: result.status ?? 409, message: result.message ?? 'Sessiya yopilmadi' },
        result.status ?? 409,
      );
    }
  }

  private noConnection() {
    return new ServiceUnavailableException("Klubda internet yo'q. Kassaga murojaat qiling");
  }

  private async activate(id: string): Promise<void> {
    await this.prisma.walletHold.updateMany({
      where: { id, status: WalletHoldStatus.PENDING },
      data: { status: WalletHoldStatus.ACTIVE },
    });
  }

  private async release(id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const h = await this.lockHold(tx, id);
      if (h?.status === WalletHoldStatus.PENDING) await this.settle(tx, h, null, false);
    });
  }

  /** Natijasi noma'lum qolgan startlar (javob yo'qolgan yoki API qayta ishga tushgan) */
  private async reconcile(clubId: string): Promise<void> {
    const holds = await this.prisma.walletHold.findMany({
      where: { clubId, status: WalletHoldStatus.PENDING },
      select: { id: true },
    });
    for (const { id } of holds) {
      if (this.inFlight.has(id)) continue;
      this.inFlight.add(id);
      void this.send(clubId, { type: 'check', sessionId: id }, CHECK_TIMEOUT_MS)
        .then(({ result }) => {
          if (result) return result.ok ? this.activate(id) : this.release(id);
        })
        .catch((e) => this.logger.error(`Ushlash ${id} aniqlanmadi: ` + String(e)))
        .finally(() => this.inFlight.delete(id));
    }
  }

  // ---------------------------------------------------------------- Hisob-kitob

  private async lockHold(tx: Tx, id: string, clubId?: string): Promise<WalletHold | null> {
    await tx.$queryRaw`SELECT 1 FROM "WalletHold" WHERE "id" = ${id}::uuid FOR UPDATE`;
    return tx.walletHold.findFirst({ where: { id, ...(clubId && { clubId }) } });
  }

  /** Sessiya → mijoz: shu klubda ushlash bo'lsagina hamyon sessiyasi deb tan olinadi */
  async owners(tx: Tx, clubId: string, sessionIds: string[]): Promise<Map<string, string>> {
    if (sessionIds.length === 0) return new Map();
    const rows = await tx.walletHold.findMany({
      where: { clubId, id: { in: sessionIds } },
      select: { id: true, userId: true },
    });
    return new Map(rows.map((r) => [r.id, r.userId]));
  }

  /**
   * Glavniydan kelgan holatlar (yozuvlar bilan bitta tranzaksiyada). Holat to'liq keladi va
   * takrorlanishi mumkin: har amal o'z kaliti bilan bir marta yoziladi.
   */
  async applyStates(tx: Tx, clubId: string, states: HoldState[], canExtend: boolean) {
    const outcome: HoldOutcome = { settled: [], delivered: [] };
    const holds: { sessionId: string; main: string; bonus: string }[] = [];
    for (const s of states) {
      let h = await this.lockHold(tx, s.sessionId, clubId);
      if (!h) continue;
      if (h.status === WalletHoldStatus.SETTLED) {
        await this.afterSettled(tx, h, s, outcome);
        continue;
      }
      if (s.ended) {
        await this.settle(tx, h, s, false);
        outcome.settled.push(h.id);
        outcome.delivered.push(...s.orders.filter((o) => o.delivered).map((o) => o.id));
        continue;
      }
      h = await tx.walletHold.update({
        where: { id: h.id },
        data: {
          status: WalletHoldStatus.ACTIVE,
          state: s,
          pricePerMinute: BigInt(s.pricePerMinute),
        },
      });
      if (canExtend) h = await this.extend(tx, h, s);
      holds.push({ sessionId: h.id, main: h.main.toString(), bonus: h.bonus.toString() });
    }
    return { outcome, holds };
  }

  /** Internet bor: ushlangan pul yana HOLD_MINUTES ga yetkaziladi (mijoz balansi yetganicha). */
  private async extend(tx: Tx, h: WalletHold, s: HoldState): Promise<WalletHold> {
    const left = h.main + h.bonus - holdSpent(s).total;
    if (left >= h.pricePerMinute * BigInt(HOLD_REFILL_MINUTES)) return h;
    const w = await this.wallets.lock(tx, h.walletId);
    const want = h.pricePerMinute * BigInt(HOLD_MINUTES) - left;
    const bonus = min(w.bonusBalance, want);
    const main = min(w.balance, want - bonus);
    // Mayda bo'laklar tarixni to'ldirmasin; faqat vaqt tugayotganda oxirgi so'm ham olinadi
    const worth = main + bonus >= h.pricePerMinute * 10n || left < h.pricePerMinute * 15n;
    if (main + bonus === 0n || !worth) return h;
    const parts = h.parts + 1;
    await this.wallets.applySplit(
      {
        walletId: h.walletId,
        clubId: h.clubId,
        type: LedgerType.HOLD,
        refId: h.id,
        idempotencyKey: `hold:${h.id}:${parts}`,
      },
      { main: -main, bonus: -bonus },
      tx,
    );
    return tx.walletHold.update({
      where: { id: h.id },
      data: { main: h.main + main, bonus: h.bonus + bonus, parts },
    });
  }

  /** Ushlangan pul to'liq qaytadi, keyin haqiqiy sarf odatdagi yozuvlar bilan yechiladi. */
  private async settle(tx: Tx, h: WalletHold, s: HoldState | null, forced: boolean): Promise<void> {
    const base = { walletId: h.walletId, clubId: h.clubId };
    await this.wallets.applySplit(
      { ...base, type: LedgerType.HOLD, refId: h.id, idempotencyKey: `hold:${h.id}:release` },
      { main: h.main, bonus: h.bonus },
      tx,
    );
    // Glavniy ushlangandan ortiq yecha olmaydi
    const left = { main: h.main, bonus: h.bonus };
    const take = (part: { main: string; bonus: string }) => {
      const main = min(BigInt(part.main), left.main);
      const bonus = min(BigInt(part.bonus), left.bonus);
      left.main -= main;
      left.bonus -= bonus;
      return { main: -main, bonus: -bonus };
    };
    if (s) {
      const total = holdSpent(s);
      if (total.main > h.main || total.bonus > h.bonus) {
        this.logger.warn(`Sessiya ${h.id}: sarf ushlangandan ko'p, ortig'i olinmadi`);
      }
      await this.wallets.applySplit(
        {
          ...base,
          type: LedgerType.SESSION_CHARGE,
          refId: h.id,
          idempotencyKey: `session:${h.id}:settled`,
        },
        take(s),
        tx,
      );
      for (const o of s.orders) {
        await this.wallets.applySplit(
          { ...base, type: LedgerType.ORDER_CHARGE, refId: o.id, idempotencyKey: 'order:' + o.id },
          take(o),
          tx,
        );
      }
    }
    await tx.walletHold.update({
      where: { id: h.id },
      data: {
        status: WalletHoldStatus.SETTLED,
        settledAt: this.clock.now(),
        forced,
        ...(s && { state: s }),
      },
    });
  }

  /** Yopilgandan keyin: bekor qilingan buyurtma puli qaytadi; kechikkan yakuniy holat farqi yechiladi. */
  private async afterSettled(tx: Tx, h: WalletHold, s: HoldState, outcome: HoldOutcome) {
    for (const o of s.orders) {
      if (BigInt(o.main) + BigInt(o.bonus) > 0n) {
        if (o.delivered) outcome.delivered.push(o.id);
        continue;
      }
      const key = 'order:' + o.id;
      // Boshqa klub yozuviga tegilmasin
      const charged = await tx.ledgerEntry.count({
        where: {
          walletId: h.walletId,
          clubId: h.clubId,
          type: LedgerType.ORDER_CHARGE,
          idempotencyKey: { in: [key, key + ':bonus'] },
        },
      });
      if (charged) await this.wallets.refundCharge(h.walletId, key, key + ':refund', tx);
    }
    if (!h.forced || !s.ended) return;
    const extra = holdSpent(s).total - holdSpent(holdStateOf(h)).total;
    if (extra > 0n) {
      const w = await this.wallets.lock(tx, h.walletId);
      const amount = min(extra, w.balance + w.bonusBalance);
      if (amount > 0n) {
        await this.wallets.charge(
          {
            walletId: h.walletId,
            clubId: h.clubId,
            amount,
            type: LedgerType.SESSION_CHARGE,
            refId: h.id,
            idempotencyKey: `session:${h.id}:late`,
          },
          tx,
        );
      }
    }
    await tx.walletHold.update({ where: { id: h.id }, data: { forced: false, state: s } });
  }

  /** Tranzaksiyadan keyin: keshbek va mijozga xabar */
  async afterPush(o: HoldOutcome): Promise<void> {
    for (const id of o.settled) {
      await this.loyalty.cashbackForSession(id);
      const session = await this.prisma.session.findUnique({ where: { id } });
      if (session) void this.notifications.sessionEnded(session);
    }
    for (const id of o.delivered) await this.loyalty.cashbackForOrder(id);
  }

  /** Bog'lanish uzildi yoki glavniy almashdi: oxirgi ma'lum holat bo'yicha yopiladi. */
  async settleClub(tx: Tx, clubId: string): Promise<void> {
    const open = await tx.walletHold.findMany({
      where: { clubId, status: OPEN },
      select: { id: true },
    });
    for (const { id } of open) {
      const h = await this.lockHold(tx, id);
      if (h && h.status !== WalletHoldStatus.SETTLED)
        await this.settle(tx, h, holdStateOf(h), true);
    }
  }

  /** Glavniy uzoq jim: mijoz puli abadiy ushlanib qolmasin. */
  async expire(): Promise<number> {
    const before = new Date(this.clock.now().getTime() - HOLD_EXPIRE_HOURS * 3600_000);
    const clubs = await this.prisma.glavniyLink.findMany({
      where: {
        OR: [{ lastSyncAt: { lt: before } }, { lastSyncAt: null, linkedAt: { lt: before } }],
        club: { walletHolds: { some: { status: OPEN } } },
      },
      select: { clubId: true },
    });
    for (const { clubId } of clubs) {
      await this.prisma.$transaction((tx) => this.settleClub(tx, clubId), { timeout: 60_000 });
      this.logger.warn(
        `Klub ${clubId}: glavniy ${HOLD_EXPIRE_HOURS} soat jim, ushlangan pullar qaytarildi`,
      );
    }
    return clubs.length;
  }
}
