import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  LedgerType,
  PcStatus,
  Prisma,
  SessionPayMode,
  SessionStatus,
  type Session,
} from '@prisma/client';
import {
  ServerToAgentEvent,
  SessionEndReason,
  clubAccessState,
  isClubUsable,
  type SessionEndReasonValue,
  type SessionStartPayload,
  type SessionTickPayload,
  discountedPrice,
  discountPctFor,
  discountTiersSchema,
  roundUpTo,
} from '@clubpass/shared';
import { randomUUID } from 'node:crypto';
import type { Booking, Package } from '@prisma/client';
import { BookingsService } from '../bookings/bookings.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { isPackageAvailable, packageMinutes } from './package-timing';
import { ClockService } from '../infra/infra.module';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { signPaidUntil } from '../realtime/agent-key';
import { RealtimeService } from '../realtime/realtime.service';
import { InsufficientFundsException, WalletService } from '../wallet/wallet.service';
import { QrTokenService } from './qr-token.service';
import {
  MIN_START_MINUTES,
  pricePerMinute,
  selectTariff,
  WARNING_MINUTES,
} from './tariff-selection';

const MINUTE_MS = 60_000;
/**
 * Navbatdagi daqiqa paidUntil'dan shuncha oldin yechiladi — agent yangi paidUntil'ni o'z vaqtida oladi
 * (tick oralig'i, tarmoq kechikishi va qisqa uzilishlar uchun zaxira bilan).
 */
export const CHARGE_LEAD_MS = 15_000;
/**
 * Agent uzilgan bo'lsa yechim to'xtaydi (PC paidUntil'da o'zi qulflanadi), sessiya esa ochiq turadi:
 * qisqa uzilish yoki router qayta yuklanishi mijoz vaqtini yo'qotmasin. paidUntil'dan shuncha
 * o'tib ham qaytmasa — AGENT_OFFLINE.
 */
export const OFFLINE_END_MS = 3 * 60_000;
/** API ishga tushgach agentlar qayta ulanib ulgurishi uchun — bu vaqt ichida AGENT_OFFLINE qilinmaydi. */
export const BOOT_GRACE_MS = 90_000;

export type ChargeResult = 'charged' | 'not_due' | 'ended' | 'skipped';

@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly wallets: WalletService,
    private readonly qr: QrTokenService,
    private readonly realtime: RealtimeService,
    private readonly clock: ClockService,
    private readonly notifications: NotificationsService,
    private readonly bookings: BookingsService,
    private readonly loyalty: LoyaltyService,
  ) {
    this.bootedAt = this.clock.now().getTime();
  }

  /** Servis yaratilgan payt (BOOT_GRACE_MS uchun). */
  private readonly bootedAt: number;

  /**
   * Bron tekshiruvi: PC ushlab turish oynasida bo'lsa — faqat bron egasi (Mini App bronida
   * `userId`, admin bronida `bookingId` bilan xodim) ochadi. Mos bron qaytariladi yoki null.
   */
  private async checkReservation(
    pcId: string,
    who: { userId?: string; bookingId?: string },
    timeZone: string,
  ): Promise<Booking | null> {
    const reservation = await this.bookings.reservationFor(pcId, this.clock.now());
    if (!reservation) {
      if (who.bookingId) throw new ConflictException('Bron topilmadi yoki vaqti emas');
      return null;
    }
    const mine =
      (who.userId !== undefined && reservation.userId === who.userId) ||
      (who.bookingId !== undefined && reservation.id === who.bookingId);
    if (!mine) {
      throw new ConflictException(
        'Kompyuter ' + this.clubTime(reservation.startsAt, timeZone) + ' ga band qilingan',
      );
    }
    return reservation;
  }

  private clubTime(d: Date, timeZone: string): string {
    return new Intl.DateTimeFormat('ru-RU', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  }

  // ---------------------------------------------------------------- Mini App

  /**
   * QR skanerlangach ko'rsatiladigan ma'lumot. Token shu foydalanuvchiga band qilinadi
   * (QR_CLAIM_TTL_SEC), ekranga esa yangi QR chiqadi.
   */
  async preview(userId: string, token: string) {
    const pcId = await this.claimQr(token, userId);
    const ctx = await this.loadStartContext(pcId);
    const wallet = await this.wallets.getByUserId(userId);
    const discountPct = await this.loyaltyDiscount(
      userId,
      ctx.pc.clubId,
      ctx.pc.club.discountTiers,
    );
    const perMinute = discountedPrice(ctx.perMinute, discountPct);
    const minRequired = perMinute * MIN_START_MINUTES;
    const active = await this.prisma.session.findFirst({
      where: { userId, status: SessionStatus.ACTIVE },
      select: { id: true },
    });
    const reservation = await this.bookings.reservationFor(pcId, this.clock.now());
    const reservedForOther = reservation !== null && reservation.userId !== userId;
    // O'z broni bo'lsa depozit sessiya boshlanganda qaytadi — balansga qo'shib hisoblanadi
    const balance =
      wallet.balance +
      wallet.bonusBalance +
      (reservation && !reservedForOther ? reservation.deposit : 0n);
    const next = reservation ? null : await this.bookings.nextBooking(pcId, 180);
    return {
      pc: { id: ctx.pc.id, number: ctx.pc.number, status: ctx.pc.status, online: ctx.online },
      club: {
        id: ctx.pc.club.id,
        name: ctx.pc.club.name,
        address: ctx.pc.club.address,
        timezone: ctx.pc.club.timezone,
      },
      zone: { id: ctx.pc.zone.id, name: ctx.pc.zone.name },
      tariff: ctx.tariff && {
        id: ctx.tariff.id,
        name: ctx.tariff.name,
        pricePerHour: ctx.tariff.pricePerHour,
        pricePerMinute: perMinute,
        /** Doimiy mijoz chegirmasi, % (0 — yo'q) */
        discountPct,
      },
      balance,
      /** Shundan bonus (avval shu sarflanadi) */
      bonusBalance: wallet.bonusBalance,
      minRequired,
      packages: ctx.packages.map((p) => ({
        id: p.id,
        name: p.name,
        price: p.price,
        minutes: p.minutes,
        affordable: balance >= p.price,
      })),
      hasActiveSession: Boolean(active),
      /** PC boshqa mijozga band qilingan (ushlab turish oynasi) */
      reservedUntil: reservedForOther ? reservation.startsAt : null,
      /** O'z broni: depozit qaytariladi */
      myBooking:
        reservation && !reservedForOther
          ? { id: reservation.id, deposit: reservation.deposit }
          : null,
      /** Yaqin 3 soatda shu PC'ga bron bor — sessiya o'sha vaqtgacha bo'lishi kerak */
      nextBookingAt: next?.startsAt ?? null,
      canStart:
        ctx.online &&
        ctx.pc.status === PcStatus.IDLE &&
        ctx.tariff !== null &&
        !active &&
        !reservedForOther &&
        balance >= minRequired,
    };
  }

  /**
   * QR token bilan sessiyani boshlaydi: birinchi daqiqa darhol yechiladi. Paket tanlansa — paket
   * narxi bir martada yechiladi, `paidUntil` paket oxiriga qo'yiladi; paket tugagach sessiya
   * daqiqalik tarifda davom etadi (balans yetmasa — NO_BALANCE).
   */
  async start(userId: string, token: string, packageId?: string) {
    const pcId = await this.claimQr(token, userId);
    // Token shu yerda (tekshiruvlardan keyin) iste'mol qilinadi: ikkinchi skaner/so'rov ishlamaydi
    return this.startWallet(userId, pcId, packageId, async () => {
      if ((await this.qr.consumeClaim(token, userId)) !== pcId) {
        throw new GoneException('QR kod eskirgan, qaytadan skanerlang');
      }
    });
  }

  /**
   * Hamyon sessiyasi berilgan PC'da (QR yoki kassir bergan bir martalik kod bilan).
   * `beforeCommit` — barcha tekshiruvlar o'tgach, sessiya yozilishidan oldin (QR tokenni yoqish).
   */
  async startWallet(
    userId: string,
    pcId: string,
    packageId?: string,
    beforeCommit?: () => Promise<void>,
  ) {
    const ctx = await this.loadStartContext(pcId);
    if (!ctx.online || ctx.pc.status !== PcStatus.IDLE) {
      throw new ConflictException('Kompyuter hozir band yoki ulanmagan');
    }
    if (!ctx.tariff) throw new ConflictException("Bu zonada hozir amal qiladigan tarif yo'q");
    const tariff = ctx.tariff;

    const active = await this.prisma.session.findFirst({
      where: { userId, status: SessionStatus.ACTIVE },
      select: { id: true },
    });
    if (active) throw new ConflictException('Sizda allaqachon faol sessiya bor');

    const reservation = await this.checkReservation(pcId, { userId }, ctx.pc.club.timezone);
    const pkg = packageId ? this.pickPackage(ctx, packageId) : null;
    const wallet = await this.wallets.getByUserId(userId);
    // Doimiy mijoz chegirmasi: shu klubda o'ynagan soatlariga qarab (sessiya davomida o'zgarmaydi)
    const discountPct = await this.loyaltyDiscount(
      userId,
      ctx.pc.clubId,
      ctx.pc.club.discountTiers,
    );
    const perMinute = discountedPrice(ctx.perMinute, discountPct);
    // Bonus ham o'yin vaqtiga ketadi; o'z bronining depoziti startda qaytadi
    const available = wallet.balance + wallet.bonusBalance + (reservation?.deposit ?? 0n);
    if (available < (pkg ? pkg.price : perMinute * MIN_START_MINUTES)) {
      throw new InsufficientFundsException();
    }
    // Birinchi yechim: paket narxi yoki birinchi daqiqa
    const firstCharge = pkg ? pkg.price : perMinute;
    const firstMinutes = pkg ? pkg.minutes : 1;

    await beforeCommit?.();

    const sessionId = randomUUID();
    const now = this.clock.now();
    let session: Session;
    let balanceAfter: bigint;
    try {
      ({ session, balanceAfter } = await this.prisma.$transaction(async (tx) => {
        const locked = await tx.pc.updateMany({
          where: { id: pcId, status: PcStatus.IDLE },
          data: { status: PcStatus.IN_USE },
        });
        if (locked.count !== 1) throw new ConflictException('Kompyuter hozir band');

        const created = await tx.session.create({
          data: {
            id: sessionId,
            pcId,
            userId,
            tariffId: tariff.id,
            clubId: ctx.pc.clubId,
            startedAt: now,
            pricePerMinute: perMinute,
            discountPct,
            chargedMinutes: firstMinutes,
            totalCharged: firstCharge,
            paidUntil: new Date(now.getTime() + firstMinutes * MINUTE_MS),
            ...(pkg && { packageId: pkg.id, packageName: pkg.name, packagePrice: pkg.price }),
          },
        });
        // Bron egasi keldi: bron yopiladi, depozit hamyonga qaytadi (keyin odatdagi yechim)
        if (reservation) await this.bookings.consumeForSession(tx, reservation, sessionId);
        const r = await this.wallets.charge(
          {
            walletId: wallet.id,
            amount: firstCharge,
            type: LedgerType.SESSION_CHARGE,
            refId: sessionId,
            clubId: ctx.pc.clubId,
            idempotencyKey: 'session:' + sessionId + (pkg ? ':package' : ':min:1'),
          },
          tx,
        );
        return { session: created, balanceAfter: r.balance + r.bonusBalance };
      }));
    } catch (err) {
      // Sessiya ochilmadi — agentga yangi QR
      await this.reissueQr(pcId);
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('Kompyuterda yoki sizda allaqachon faol sessiya bor');
      }
      throw err;
    }

    this.realtime.toAgent(
      pcId,
      ServerToAgentEvent.SessionStart,
      this.startPayload(session, balanceAfter, ctx.pc.agentKeyHash),
    );
    this.emitPc(pcId, ctx.pc.clubId, PcStatus.IN_USE);
    this.emitSession(session);
    return { ...session, balance: balanceAfter };
  }

  /**
   * Admin PC'ni naqd to'laydigan mijoz uchun ochadi. Daqiqalar xuddi shu tarif bo'yicha hisoblanadi,
   * summa joriy kassa smenasiga tushadi. `prepaidMinutes` berilsa — shuncha daqiqadan keyin qulf;
   * `prepaidAmount` (mijoz bergan summa) berilsa — daqiqalar tarif bo'yicha hisoblanadi.
   */
  async startCash(
    pcId: string,
    staffUserId: string,
    shiftId: string,
    prepaid: {
      prepaidMinutes?: number;
      prepaidAmount?: bigint;
      packageId?: string;
      bookingId?: string;
      /** Bepul (cheksiz): har daqiqa 0 so'm, tarif shart emas */
      free?: boolean;
    } = {},
  ) {
    const ctx = await this.loadStartContext(pcId);
    const free = prepaid.free === true;
    const reservation = await this.checkReservation(
      pcId,
      { bookingId: prepaid.bookingId },
      ctx.pc.club.timezone,
    );
    if (!ctx.online || ctx.pc.status !== PcStatus.IDLE) {
      throw new ConflictException('Kompyuter hozir band yoki ulanmagan');
    }
    if (!ctx.tariff && !free) {
      throw new ConflictException("Bu zonada hozir amal qiladigan tarif yo'q");
    }
    const tariff = ctx.tariff;
    const now = this.clock.now();
    let prepaidMinutes = free ? null : (prepaid.prepaidMinutes ?? null);
    if (prepaid.prepaidAmount !== undefined) {
      const minutes = prepaid.prepaidAmount / ctx.perMinute;
      if (minutes < 1n) throw new BadRequestException('Summa bir daqiqaga ham yetmaydi');
      if (minutes > 24n * 60n) throw new BadRequestException('Bir sessiya 24 soatdan oshmasin');
      prepaidMinutes = Number(minutes);
    }
    // Paket: narxi naqd olinadi (smenaga), paket tugagach qulf
    const pkg = prepaid.packageId && !free ? this.pickPackage(ctx, prepaid.packageId) : null;
    if (pkg) prepaidMinutes = pkg.minutes;
    const perMinute = free ? 0n : ctx.perMinute;
    const firstCharge = pkg ? pkg.price : perMinute;
    const firstMinutes = pkg ? pkg.minutes : 1;

    const session = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.pc.updateMany({
        where: { id: pcId, status: PcStatus.IDLE },
        data: { status: PcStatus.IN_USE },
      });
      if (locked.count !== 1) throw new ConflictException('Kompyuter hozir band');
      const created = await tx.session.create({
        data: {
          pcId,
          payMode: SessionPayMode.CASH,
          openedById: staffUserId,
          shiftId,
          prepaidMinutes,
          prepaidAmount: pkg ? pkg.price : free ? null : (prepaid.prepaidAmount ?? null),
          tariffId: tariff?.id ?? null,
          isFree: free,
          clubId: ctx.pc.clubId,
          startedAt: now,
          pricePerMinute: perMinute,
          chargedMinutes: firstMinutes,
          totalCharged: firstCharge,
          paidUntil: new Date(now.getTime() + firstMinutes * MINUTE_MS),
          ...(pkg && { packageId: pkg.id, packageName: pkg.name, packagePrice: pkg.price }),
        },
      });
      // Admin bron bo'yicha ochdi (Mini App bronining depoziti mijoz hamyoniga qaytadi)
      if (reservation) await this.bookings.consumeForSession(tx, reservation, created.id);
      return created;
    });
    // Ekrandagi QR endi kerak emas
    await this.qr.revokeForPc(pcId);
    this.realtime.toAgent(
      pcId,
      ServerToAgentEvent.SessionStart,
      this.startPayload(session, 0n, ctx.pc.agentKeyHash),
    );
    this.emitPc(pcId, ctx.pc.clubId, PcStatus.IN_USE);
    this.emitSession(session);
    return session;
  }

  /** Mijoz o'z sessiyasini tugatadi. */
  async endByUser(userId: string, sessionId: string) {
    const session = await this.prisma.session.findFirst({ where: { id: sessionId, userId } });
    if (!session) throw new NotFoundException('Sessiya topilmadi');
    return (await this.end(sessionId, SessionEndReason.UserRequest)) ?? session;
  }

  activeForUser(userId: string) {
    return this.prisma.session.findFirst({
      where: { userId, status: SessionStatus.ACTIVE },
      include: {
        pc: { select: { number: true } },
        club: { select: { name: true } },
      },
    });
  }

  historyForUser(userId: string, limit: number) {
    return this.prisma.session.findMany({
      where: { userId },
      orderBy: { startedAt: 'desc' },
      take: limit,
      include: {
        pc: { select: { number: true } },
        club: { select: { name: true } },
      },
    });
  }

  // ---------------------------------------------------------------- Xodim amallari

  /** Doimiy mijoz chegirmasi: shu klubdagi barcha sessiyalarda yechilgan daqiqalar bo'yicha. */
  private async loyaltyDiscount(
    userId: string,
    clubId: string,
    tiersJson: unknown,
  ): Promise<number> {
    const parsed = discountTiersSchema.safeParse(tiersJson ?? []);
    if (!parsed.success || parsed.data.length === 0) return 0;
    const agg = await this.prisma.session.aggregate({
      where: { userId, clubId },
      _sum: { chargedMinutes: true },
    });
    return discountPctFor(parsed.data, agg._sum.chargedMinutes ?? 0);
  }

  /** PC'dagi faol sessiya (yo'q bo'lsa 409). */
  async activeOnPc(pcId: string): Promise<Session> {
    const s = await this.prisma.session.findFirst({
      where: { pcId, status: SessionStatus.ACTIVE },
    });
    if (!s) throw new ConflictException("Bu kompyuterda faol sessiya yo'q");
    return s;
  }

  /** Sessiyani qulflab, keyingi amal uchun o'qiydi (tranzaksiya ichida, poygasiz). */
  private async lockActive(tx: Prisma.TransactionClient, sessionId: string): Promise<Session> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Session" WHERE "id" = ${sessionId}::uuid AND "status" = 'ACTIVE' FOR UPDATE`;
    if (rows.length === 0) throw new ConflictException('Sessiya allaqachon yopilgan');
    return tx.session.findUniqueOrThrow({ where: { id: sessionId } });
  }

  /** Agentga joriy sessiya holatini qayta yuborish (vaqt qo'shilganda, davom ettirilganda). */
  private async resyncAgent(s: Session): Promise<void> {
    const pc = await this.prisma.pc.findUniqueOrThrow({
      where: { id: s.pcId },
      select: { agentKeyHash: true },
    });
    const wallet = s.userId
      ? await this.prisma.wallet.findUnique({ where: { userId: s.userId } })
      : null;
    this.realtime.toAgent(
      s.pcId,
      ServerToAgentEvent.SessionStart,
      this.startPayload(s, (wallet?.balance ?? 0n) + (wallet?.bonusBalance ?? 0n), pc.agentKeyHash),
    );
  }

  /**
   * Pauza: billing to'xtaydi, PC qulflanadi (o'yinlar yopiladi), sessiya ochiq qoladi.
   * Boshqa mijoz bu PC'da sessiya ocha olmaydi (PC band).
   */
  async pause(pcId: string): Promise<Session> {
    const active = await this.activeOnPc(pcId);
    const s = await this.prisma.$transaction(async (tx) => {
      const cur = await this.lockActive(tx, active.id);
      if (cur.pausedAt) throw new ConflictException('Sessiya allaqachon pauzada');
      return tx.session.update({ where: { id: cur.id }, data: { pausedAt: this.clock.now() } });
    });
    this.realtime.toAgent(pcId, ServerToAgentEvent.PcLock, { maintenance: false, paused: true });
    this.emitSession(s);
    return s;
  }

  /** Davom ettirish: pauzagacha qolgan to'langan vaqt saqlanadi, paidUntil suriladi. */
  async resume(pcId: string): Promise<Session> {
    if (!this.realtime.isAgentOnline(pcId)) {
      throw new ConflictException('Kompyuter ulanmagan — yoqilgach davom ettiring');
    }
    const active = await this.activeOnPc(pcId);
    const now = this.clock.now();
    const s = await this.prisma.$transaction(async (tx) => {
      const cur = await this.lockActive(tx, active.id);
      if (!cur.pausedAt) throw new ConflictException('Sessiya pauzada emas');
      const remaining = Math.max(0, cur.paidUntil.getTime() - cur.pausedAt.getTime());
      return tx.session.update({
        where: { id: cur.id },
        data: {
          pausedAt: null,
          pausedMs: cur.pausedMs + (now.getTime() - cur.pausedAt.getTime()),
          paidUntil: new Date(now.getTime() + remaining),
        },
      });
    });
    await this.resyncAgent(s);
    this.emitSession(s);
    return s;
  }

  /**
   * Naqd sessiyaga vaqt qo'shish (mijoz qo'shimcha pul berdi). Faqat vaqti belgilangan
   * (prepaidMinutes) sessiyalar uchun — "Chiqish"gacha sessiyada cheklov yo'q.
   */
  async addTime(pcId: string, input: { minutes?: number; amount?: bigint }): Promise<Session> {
    const active = await this.activeOnPc(pcId);
    const s = await this.prisma.$transaction(async (tx) => {
      const cur = await this.lockActive(tx, active.id);
      if (cur.payMode !== SessionPayMode.CASH) {
        throw new ConflictException(
          "Hamyon sessiyasiga vaqt qo'shilmaydi — mijoz balansini to'ldiring",
        );
      }
      if (cur.prepaidMinutes === null) {
        throw new ConflictException(
          "Bu sessiya vaqtsiz («Chiqish»gacha) — vaqt qo'shish shart emas",
        );
      }
      let minutes = input.minutes ?? 0;
      if (input.amount !== undefined) {
        const m = input.amount / cur.pricePerMinute;
        if (m < 1n) throw new BadRequestException('Summa bir daqiqaga ham yetmaydi');
        minutes = Number(m);
      }
      if (cur.prepaidMinutes + minutes > 24 * 60) {
        throw new BadRequestException('Bir sessiya 24 soatdan oshmasin');
      }
      return tx.session.update({
        where: { id: cur.id },
        data: {
          prepaidMinutes: cur.prepaidMinutes + minutes,
          ...(input.amount !== undefined && {
            prepaidAmount: (cur.prepaidAmount ?? 0n) + input.amount,
          }),
        },
      });
    });
    if (!s.pausedAt) await this.resyncAgent(s);
    this.emitSession(s);
    return s;
  }

  /**
   * Bepul daqiqalar: keyingi N daqiqa 0 so'mdan yechiladi. Naqd vaqtli sessiyada
   * oldindan to'langan daqiqalar ham shuncha ko'payadi (bepul vaqt ularni yemasin).
   */
  async addFreeTime(pcId: string, minutes: number): Promise<Session> {
    const active = await this.activeOnPc(pcId);
    const s = await this.prisma.$transaction(async (tx) => {
      const cur = await this.lockActive(tx, active.id);
      return tx.session.update({
        where: { id: cur.id },
        data: {
          freeMinutes: { increment: minutes },
          freeMinutesLeft: { increment: minutes },
          ...(cur.prepaidMinutes !== null && {
            prepaidMinutes: Math.min(24 * 60, cur.prepaidMinutes + minutes),
          }),
        },
      });
    });
    if (!s.pausedAt) await this.resyncAgent(s);
    this.emitSession(s);
    return s;
  }

  /**
   * Qo'shimcha to'lov (jarima): sessiya summasiga qo'shiladi. Hamyon sessiyasida darhol
   * hamyondan yechiladi (yetmasa 402); naqdda — sessiya yopilganda smenaga.
   */
  async addPenalty(pcId: string, amount: bigint): Promise<Session> {
    const active = await this.activeOnPc(pcId);
    const s = await this.prisma.$transaction(async (tx) => {
      const cur = await this.lockActive(tx, active.id);
      if (cur.payMode === SessionPayMode.WALLET) {
        const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId: cur.userId! } });
        await this.wallets.debit(
          {
            walletId: wallet.id,
            amount,
            type: LedgerType.SESSION_CHARGE,
            refId: cur.id,
            clubId: cur.clubId,
            idempotencyKey: 'session:' + cur.id + ':penalty:' + randomUUID(),
          },
          tx,
        );
      }
      return tx.session.update({
        where: { id: cur.id },
        data: { totalCharged: { increment: amount }, penaltyTotal: { increment: amount } },
      });
    });
    if (!s.pausedAt) await this.resyncAgent(s);
    this.emitSession(s);
    return s;
  }

  // ---------------------------------------------------------------- Umumiy

  /**
   * Sessiyani yopadi (idempotent: allaqachon yopilgan bo'lsa null).
   * PC IDLE (agent ulangan bo'lsa) yoki OFFLINE holatga o'tadi.
   */
  async end(
    sessionId: string,
    reason: SessionEndReasonValue,
    status: SessionStatus = SessionStatus.ENDED,
  ): Promise<Session | null> {
    const ended = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Session" WHERE "id" = ${sessionId}::uuid AND "status" = 'ACTIVE' FOR UPDATE`;
      if (rows.length === 0) return null;
      let s = await tx.session.update({
        where: { id: sessionId },
        data: { status, endedAt: this.clock.now(), endReason: reason },
      });
      // Naqd: summa klub belgilagan qadamga yuqoriga yaxlitlanadi (mayda pul yo'q)
      if (s.payMode === SessionPayMode.CASH) {
        const club = await tx.club.findUniqueOrThrow({
          where: { id: s.clubId },
          select: { cashRounding: true },
        });
        const rounded = roundUpTo(s.totalCharged, club.cashRounding);
        if (rounded !== s.totalCharged) {
          s = await tx.session.update({ where: { id: s.id }, data: { totalCharged: rounded } });
        }
      }
      await tx.pc.updateMany({
        where: { id: s.pcId, status: PcStatus.IN_USE },
        data: { status: this.realtime.isAgentOnline(s.pcId) ? PcStatus.IDLE : PcStatus.OFFLINE },
      });
      return s;
    });
    if (!ended) return null;

    this.realtime.toAgent(ended.pcId, ServerToAgentEvent.SessionEnd, {
      sessionId: ended.id,
      reason,
    });
    const pc = await this.prisma.pc.findUniqueOrThrow({ where: { id: ended.pcId } });
    this.emitPc(pc.id, pc.clubId, pc.status, pc.lastSeenAt);
    this.emitSession(ended);
    if (pc.status === PcStatus.IDLE) await this.reissueQr(pc.id);
    // Keshbek: hamyon sessiyasida asosiy hisobdan sarflanganining klub belgilagan ulushi
    if (ended.userId) await this.loyalty.cashbackForSession(ended.id);
    void this.notifications.sessionEnded(ended);
    return ended;
  }

  /**
   * Billing: navbatdagi daqiqani yechadi (agar vaqti kelgan bo'lsa).
   * Balans yetmasa — NO_BALANCE, agent uzilgan bo'lsa — AGENT_OFFLINE bilan yopadi.
   */
  async chargeNextMinute(sessionId: string): Promise<ChargeResult> {
    const now = this.clock.now();
    let outcome:
      | { kind: 'skip' | 'not_due' | 'offline' | 'no_balance' | 'prepaid_over' }
      | { kind: 'charged'; session: Session; balance: bigint; agentKeyHash: string };
    try {
      outcome = await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "Session" WHERE "id" = ${sessionId}::uuid AND "status" = 'ACTIVE' FOR UPDATE`;
        if (rows.length === 0) return { kind: 'skip' as const };
        const s = await tx.session.findUniqueOrThrow({
          where: { id: sessionId },
          include: { pc: { select: { agentKeyHash: true } } },
        });

        // Pauza: billing to'xtagan (davom ettirilganda paidUntil suriladi)
        if (s.pausedAt) return { kind: 'not_due' as const };
        const msToPaidUntil = s.paidUntil.getTime() - now.getTime();
        if (msToPaidUntil > CHARGE_LEAD_MS) return { kind: 'not_due' as const };
        if (!this.realtime.isAgentOnline(s.pcId)) {
          // Agent uzilgan: yechilmaydi (PC paidUntil'da o'zi qulflanadi). Uzoq qaytmasa — yopiladi.
          const overdue = -msToPaidUntil > OFFLINE_END_MS;
          const booted = now.getTime() - this.bootedAt > BOOT_GRACE_MS;
          return { kind: overdue && booted ? ('offline' as const) : ('not_due' as const) };
        }
        // paidUntil o'tib ketgan (uzilish, server to'xtagani yoki kech tick) — agent o'sha paytdan beri
        // qulf edi. Mijoz o'ynamagan oraliq uchun pul olinmaydi: keyingi daqiqa hozirdan boshlanadi.
        const gapMs = Math.max(0, -msToPaidUntil);
        const base = gapMs > 0 ? now : s.paidUntil;

        const minute = s.chargedMinutes + 1;
        // Daqiqa boshida (paidUntil) amal qiladigan tarif: kunduzgi ↔ tungi oyna sessiya o'rtasida
        // almashsa, keyingi daqiqalar yangi narxda. Tarif topilmasa — oldingi narx saqlanadi.
        const pcInfo = await tx.pc.findUniqueOrThrow({
          where: { id: s.pcId },
          select: {
            club: { select: { timezone: true } },
            zone: { select: { tariffs: { where: { isActive: true } } } },
          },
        });
        // Bepul (cheksiz) sessiya tarifga bog'liq emas — narx doim 0
        const tariff = s.isFree
          ? null
          : selectTariff(pcInfo.zone.tariffs, base, pcInfo.club.timezone);
        // Chegirma tarif narxiga qo'llanadi (s.pricePerMinute allaqachon chegirmali)
        const tariffPrice = tariff
          ? discountedPrice(pricePerMinute(tariff.pricePerHour), s.discountPct)
          : s.pricePerMinute;
        const tariffId = tariff?.id ?? s.tariffId;
        // Xodim bergan bepul daqiqa — 0 so'm (narx ko'rsatkichi tarifniki bo'lib qoladi)
        const free = s.freeMinutesLeft > 0 || s.isFree;
        const price = free ? 0n : tariffPrice;
        let balance = 0n;
        if (s.payMode === SessionPayMode.CASH) {
          // Naqd: hamyon yo'q — daqiqa faqat hisoblanadi (summa smena yopilganda kassaga)
          if (s.prepaidMinutes !== null && s.chargedMinutes >= s.prepaidMinutes) {
            return { kind: 'prepaid_over' as const };
          }
        } else if (free) {
          const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId: s.userId! } });
          balance = wallet.balance + wallet.bonusBalance;
        } else {
          const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId: s.userId! } });
          // Avval bonus, keyin asosiy hisob; agentga umumiy balans
          const r = await this.wallets.charge(
            {
              walletId: wallet.id,
              amount: price,
              type: LedgerType.SESSION_CHARGE,
              refId: s.id,
              clubId: s.clubId,
              idempotencyKey: 'session:' + s.id + ':min:' + minute,
            },
            tx,
          );
          balance = r.balance + r.bonusBalance;
        }
        const updated = await tx.session.update({
          where: { id: s.id },
          data: {
            chargedMinutes: minute,
            paidUntil: new Date(base.getTime() + MINUTE_MS),
            totalCharged: { increment: price },
            // Qulf turgan oraliq o'ynalgan vaqtga qo'shilmasin (agent: startedAt + pausedMs)
            ...(gapMs > 0 && { pausedMs: { increment: gapMs } }),
            pricePerMinute: tariffPrice,
            tariffId,
            ...(s.freeMinutesLeft > 0 && { freeMinutesLeft: { decrement: 1 } }),
          },
        });
        return {
          kind: 'charged' as const,
          session: updated,
          balance,
          agentKeyHash: s.pc.agentKeyHash ?? '',
        };
      });
    } catch (err) {
      if (!(err instanceof InsufficientFundsException)) throw err;
      outcome = { kind: 'no_balance' };
    }

    switch (outcome.kind) {
      case 'skip':
        return 'skipped';
      case 'not_due':
        return 'not_due';
      case 'offline':
        await this.end(sessionId, SessionEndReason.AgentOffline);
        return 'ended';
      case 'no_balance':
        await this.end(sessionId, SessionEndReason.NoBalance);
        return 'ended';
      case 'prepaid_over':
        await this.end(sessionId, SessionEndReason.PrepaidOver);
        return 'ended';
      case 'charged':
        await this.afterCharge(outcome.session, outcome.balance, outcome.agentKeyHash);
        return 'charged';
    }
  }

  /** Agentga yangi paidUntil, admin'ga yangilanish, kerak bo'lsa ogohlantirish. */
  private async afterCharge(session: Session, balance: bigint, agentKeyHash: string) {
    const tick: SessionTickPayload = {
      sessionId: session.id,
      paidUntil: session.paidUntil.toISOString(),
      balance: balance.toString(),
      totalCharged: session.totalCharged.toString(),
      pricePerMinute: session.pricePerMinute.toString(),
      signature: signPaidUntil(agentKeyHash, session.pcId, session.id, session.paidUntil),
      serverTime: this.clock.now().toISOString(),
    };
    this.realtime.toAgent(session.pcId, ServerToAgentEvent.SessionTick, tick);
    this.emitSession(session);

    if (
      session.payMode === SessionPayMode.WALLET &&
      session.userId &&
      !session.warnedAt &&
      balance < session.pricePerMinute * WARNING_MINUTES
    ) {
      const marked = await this.prisma.session.updateMany({
        where: { id: session.id, warnedAt: null },
        data: { warnedAt: this.clock.now() },
      });
      if (marked.count === 1) {
        const minutesLeft = Number(balance / session.pricePerMinute);
        this.realtime.toAgent(session.pcId, ServerToAgentEvent.SessionWarning, {
          sessionId: session.id,
          minutesLeft,
          balance: balance.toString(),
        });
        void this.notifications.lowBalance(session.userId, minutesLeft, balance);
      }
    }
  }

  // ---------------------------------------------------------------- Yordamchi

  private async loadStartContext(pcId: string) {
    const pc = await this.prisma.pc.findUnique({
      where: { id: pcId },
      include: {
        club: {
          select: {
            id: true,
            name: true,
            address: true,
            timezone: true,
            status: true,
            trialEndsAt: true,
            discountTiers: true,
          },
        },
        zone: {
          include: {
            tariffs: { where: { isActive: true } },
            packages: {
              where: { isActive: true },
              orderBy: [{ sortOrder: 'asc' }, { price: 'asc' }],
            },
          },
        },
      },
    });
    if (!pc) throw new NotFoundException('Kompyuter topilmadi');
    // To'xtatilgan yoki sinov muddati tugagan klubda yangi sessiya ochilmaydi
    if (!isClubUsable(clubAccessState(pc.club, this.clock.now()))) {
      throw new ForbiddenException("Klub vaqtincha xizmat ko'rsatmaydi");
    }
    const tariff = selectTariff(pc.zone.tariffs, this.clock.now(), pc.club.timezone);
    const now = this.clock.now();
    return {
      pc,
      tariff,
      perMinute: tariff ? pricePerMinute(tariff.pricePerHour) : 0n,
      online: this.realtime.isAgentOnline(pcId),
      /** Hozir boshlash mumkin bo'lgan paketlar va ularning davomiyligi */
      packages: pc.zone.packages
        .filter((p) => isPackageAvailable(p, now, pc.club.timezone))
        .map((p) => ({ ...p, minutes: packageMinutes(p, now, pc.club.timezone) })),
    };
  }

  /** Tanlangan paket shu PC zonasida hozir mavjudmi; daqiqalari bilan. */
  private pickPackage(
    ctx: { packages: (Package & { minutes: number })[] },
    packageId: string,
  ): Package & { minutes: number } {
    const pkg = ctx.packages.find((p) => p.id === packageId);
    if (!pkg) throw new ConflictException('Bu paket hozir mavjud emas');
    return pkg;
  }

  /** Tokenni foydalanuvchiga band qiladi; yangi band qilinsa agent ekraniga yangi QR. */
  private async claimQr(token: string, userId: string): Promise<string> {
    const claim = await this.qr.claim(token, userId);
    if (!claim) throw new GoneException('QR kod eskirgan, qaytadan skanerlang');
    if (claim.status === 'other') {
      throw new ConflictException('Bu QR kodni boshqa foydalanuvchi skanerlagan');
    }
    if (claim.status === 'new') await this.reissueQr(claim.pcId);
    return claim.pcId;
  }

  async reissueQr(pcId: string): Promise<void> {
    if (!this.realtime.isAgentOnline(pcId)) return;
    try {
      this.realtime.toAgent(pcId, ServerToAgentEvent.QrToken, await this.qr.issue(pcId));
    } catch (err) {
      this.logger.error('QR qayta berilmadi: ' + String(err));
    }
  }

  /** Agentga `session.start` (yangi sessiya yoki qayta ulanganda resync). */
  startPayload(
    session: Session,
    balance: bigint,
    agentKeyHash: string | null,
  ): SessionStartPayload {
    return {
      sessionId: session.id,
      // Pauza vaqti o'ynalgan vaqtga kirmaydi: agent "samarali boshlanish"dan hisoblaydi
      startedAt: new Date(session.startedAt.getTime() + session.pausedMs).toISOString(),
      paidUntil: session.paidUntil.toISOString(),
      balance: balance.toString(),
      pricePerMinute: session.pricePerMinute.toString(),
      payMode: session.payMode,
      totalCharged: session.totalCharged.toString(),
      prepaidMinutes: session.prepaidMinutes,
      prepaidAmount: session.prepaidAmount?.toString() ?? null,
      packageName: session.packageName,
      signature: signPaidUntil(agentKeyHash ?? '', session.pcId, session.id, session.paidUntil),
      serverTime: this.clock.now().toISOString(),
    };
  }

  emitPc(pcId: string, clubId: string, status: PcStatus, lastSeenAt: Date | null = null) {
    this.realtime.pcStatus({
      pcId,
      clubId,
      status,
      lastSeenAt: lastSeenAt?.toISOString() ?? null,
    });
  }

  private emitSession(s: Session) {
    this.realtime.sessionUpdated({
      sessionId: s.id,
      pcId: s.pcId,
      clubId: s.clubId,
      userId: s.userId,
      payMode: s.payMode,
      status: s.status,
      totalCharged: s.totalCharged.toString(),
      paidUntil: s.paidUntil.toISOString(),
      endReason: s.endReason,
      pausedAt: s.pausedAt?.toISOString() ?? null,
    });
  }
}
