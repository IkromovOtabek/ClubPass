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
  SessionCashActionKind,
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
import type { Booking, Club, Package } from '@prisma/client';
import { BookingsService } from '../bookings/bookings.service';
import { ShiftsService } from '../cash/shifts.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { isPackageAvailable, packageMinutes } from './package-timing';
import { ClockService } from '../infra/infra.module';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { signPaidUntil } from '../realtime/agent-key';
import { RealtimeService } from '../realtime/realtime.service';
import { InsufficientFundsException, WalletService } from '../wallet/wallet.service';
import { RemoteSessionsService } from '../glavniy/remote-sessions.service';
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
 * (tick oralig'i, tarmoq kechikishi uchun zaxira). Aks holda agent har daqiqada paidUntil'da qulflanib
 * (QR ekrani) kech tick bilan qayta ochilardi, paidUntil esa har safar tick kechikishicha surilardi.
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

type CashSessionChange = {
  requestId?: string;
  minutes?: number;
  amount?: bigint;
  reason?: string;
};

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
    private readonly shifts: ShiftsService,
    private readonly remote: RemoteSessionsService,
  ) {
    this.bootedAt = this.clock.now().getTime();
  }

  /** Servis yaratilgan payt (BOOT_GRACE_MS uchun). */
  private readonly bootedAt: number;

  /** Klub holati hisob yozuvi bilan birga o'qiladi. Suspend va yechim ketma-ket bajariladi. */
  private async lockClub(tx: Prisma.TransactionClient, clubId: string) {
    const [club] = await tx.$queryRaw<
      Pick<Club, 'status' | 'trialEndsAt' | 'timezone' | 'cashRounding'>[]
    >`
      SELECT "status", "trialEndsAt", "timezone", "cashRounding"
      FROM "Club" WHERE "id" = ${clubId}::uuid FOR SHARE`;
    if (!club) throw new NotFoundException('Klub topilmadi');
    return club;
  }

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
    const busy = Boolean(active) || (await this.remote.openHold(userId)) !== null;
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
      hasActiveSession: busy,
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
        !busy &&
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
    const consume = async () => {
      if ((await this.qr.consumeClaim(token, userId)) !== pcId) {
        throw new GoneException('QR kod eskirgan, qaytadan skanerlang');
      }
    };
    const pc = await this.prisma.pc.findUniqueOrThrow({
      where: { id: pcId },
      select: { club: { select: { glavniyLinkedAt: true } } },
    });
    if (pc.club.glavniyLinkedAt) return this.startRemote(userId, pcId, packageId, consume);
    return this.startWallet(userId, pcId, { packageId, beforeCommit: consume });
  }

  /** Klub glavniydan boshqariladi: pul bulutda ushlanadi, sessiyani glavniy ochadi va hisoblaydi. */
  private async startRemote(
    userId: string,
    pcId: string,
    packageId: string | undefined,
    consume: () => Promise<void>,
  ) {
    const ctx = await this.loadStartContext(pcId);
    if (!ctx.tariff) throw new ConflictException("Bu zonada hozir amal qiladigan tarif yo'q");
    const pkg = packageId ? this.pickPackage(ctx, packageId) : null;
    const { clubId, club } = ctx.pc;
    const discountPct = await this.loyaltyDiscount(userId, clubId, club.discountTiers);
    const perMinute = discountedPrice(ctx.perMinute, discountPct);
    const [wallet, user] = await Promise.all([
      this.wallets.getByUserId(userId),
      this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { id: true, firstName: true },
      }),
    ]);
    const minRequired = pkg ? pkg.price : perMinute * MIN_START_MINUTES;
    if (wallet.balance + wallet.bonusBalance < minRequired) throw new InsufficientFundsException();
    await consume();
    const id = await this.remote.start({
      clubId,
      pcId,
      walletId: wallet.id,
      user,
      packageId: pkg?.id ?? null,
      packagePrice: pkg?.price ?? 0n,
      pricePerMinute: perMinute,
      discountPct,
      minRequired,
    });
    // Glavniy javobdan oldin yozuvni yuboradi; ulgurmasa sessiya bir necha soniyada ko'rinadi
    const [session, after] = await Promise.all([
      this.prisma.session.findUnique({ where: { id } }),
      this.wallets.getByUserId(userId),
    ]);
    return { ...(session ?? { id }), balance: after.balance + after.bonusBalance };
  }

  /**
   * Hamyon sessiyasi berilgan PC'da (QR yoki kassir bergan bir martalik kod bilan).
   * `beforeCommit` — barcha tekshiruvlar o'tgach, sessiya yozilishidan oldin (QR tokenni yoqish).
   * Glavniyda `sessionId` va chegirma bulutdan keladi.
   */
  async startWallet(
    userId: string,
    pcId: string,
    opts: {
      packageId?: string;
      beforeCommit?: () => Promise<void>;
      sessionId?: string;
      discountPct?: number;
    } = {},
  ) {
    const { packageId, beforeCommit } = opts;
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
    const discountPct =
      opts.discountPct ??
      (await this.loyaltyDiscount(userId, ctx.pc.clubId, ctx.pc.club.discountTiers));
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

    const sessionId = opts.sessionId ?? randomUUID();
    const now = this.clock.now();
    let session: Session;
    let balanceAfter: bigint;
    try {
      ({ session, balanceAfter } = await this.prisma.$transaction(async (tx) => {
        const club = await this.lockClub(tx, ctx.pc.clubId);
        if (!isClubUsable(clubAccessState(club, this.clock.now()))) {
          throw new ForbiddenException("Klub vaqtincha xizmat ko'rsatmaydi");
        }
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
        // Hamyon qulfi ostida: shu payt glavniy klubda ham boshlangan bo'lsa — bittasi qoladi
        if (
          !opts.sessionId &&
          (await tx.walletHold.count({ where: { userId, status: { not: 'SETTLED' } } }))
        ) {
          throw new ConflictException('Sizda allaqachon faol sessiya bor');
        }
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

    // Skanerlangandan keyin ekranga chiqqan yangi QR endi kerak emas (PC band)
    void this.qr
      .revokeForPc(pcId)
      .catch((e) => this.logger.warn('QR bekor qilinmadi: ' + String(e)));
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
    onStarted?: (tx: Prisma.TransactionClient, session: Session) => Promise<void>,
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
    const firstCharge = pkg?.price ?? (free ? 0n : (prepaid.prepaidAmount ?? perMinute));
    const firstMinutes = pkg ? pkg.minutes : 1;
    const cashPrepaidMinutesLeft =
      !free && !pkg && prepaid.prepaidAmount !== undefined ? prepaidMinutes! - 1 : 0;

    const session = await this.prisma.$transaction(async (tx) => {
      await this.shifts.lockOpen(tx, ctx.pc.clubId, shiftId);
      const club = await this.lockClub(tx, ctx.pc.clubId);
      if (!isClubUsable(clubAccessState(club, this.clock.now()))) {
        throw new ForbiddenException("Klub vaqtincha xizmat ko'rsatmaydi");
      }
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
          cashPrepaidMinutesLeft,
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
      await onStarted?.(tx, created);
      return created;
    });
    // Ekrandagi QR endi kerak emas
    void this.qr
      .revokeForPc(pcId)
      .catch((err) => this.logger.warn('QR bekor qilinmadi: ' + String(err)));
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
    const hold = await this.remote.openHold(userId);
    if (hold?.id === sessionId) {
      await this.remote.end(hold);
      return (await this.prisma.session.findUnique({ where: { id: sessionId } })) ?? { id: sessionId };
    }
    const session = await this.prisma.session.findFirst({
      where: { id: sessionId, userId },
      include: { club: { select: { glavniyLinkedAt: true } } },
    });
    if (!session) throw new NotFoundException('Sessiya topilmadi');
    // Glavniyning nusxasi: bulutda yopilmaydi
    if (session.club.glavniyLinkedAt) return session;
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
  async addTime(pcId: string, input: CashSessionChange): Promise<Session> {
    return this.changeCashSession(pcId, SessionCashActionKind.ADD_TIME, input, async (tx, cur) => {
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
            ...(cur.cashPrepaidMinutesLeft !== null && {
              cashPrepaidMinutesLeft: { increment: minutes },
              totalCharged: { increment: input.amount },
            }),
          }),
        },
      });
    });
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
   * Naqd jarima sessiya summasiga qo'shiladi va sessiya yopilganda smenaga tushadi.
   */
  async addPenalty(
    pcId: string,
    input: { amount: bigint; reason: string; requestId?: string },
  ): Promise<Session> {
    return this.changeCashSession(pcId, SessionCashActionKind.PENALTY, input, (tx, cur) =>
      tx.session.update({
        where: { id: cur.id },
        data: {
          totalCharged: { increment: input.amount },
          penaltyTotal: { increment: input.amount },
        },
      }),
    );
  }

  private async changeCashSession(
    pcId: string,
    kind: SessionCashActionKind,
    input: CashSessionChange,
    change: (tx: Prisma.TransactionClient, cur: Session) => Promise<Session>,
  ): Promise<Session> {
    const { requestId, amount, minutes, reason } = input;
    const active = await this.activeOnPc(pcId);
    const { session, applied } = await this.prisma.$transaction(async (tx) => {
      if (requestId) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'cash-session-action:' + requestId}))`;
        const previous = await tx.sessionCashAction.findUnique({
          where: { requestId },
          include: { session: true },
        });
        if (previous) {
          if (
            previous.session.pcId !== pcId || previous.kind !== kind ||
            previous.amount !== (amount ?? null) || previous.minutes !== (minutes ?? null) ||
            previous.reason !== (reason ?? null)
          ) {
            throw new ConflictException('So‘rov kaliti boshqa amal uchun ishlatilgan');
          }
          return { session: previous.session, applied: false };
        }
      }

      const club = await this.lockClub(tx, active.clubId);
      if (!isClubUsable(clubAccessState(club, this.clock.now()))) {
        throw new ForbiddenException("Klub vaqtincha xizmat ko'rsatmaydi");
      }
      const cur = await this.lockActive(tx, active.id);
      if (cur.payMode !== SessionPayMode.CASH) {
        throw new ConflictException('Bu amal faqat naqd sessiyada mumkin');
      }
      const session = await change(tx, cur);
      if (requestId) {
        await tx.sessionCashAction.create({
          data: { requestId, sessionId: cur.id, kind, amount, minutes, reason },
        });
      }
      return { session, applied: true };
    });
    if (applied) {
      if (!session.pausedAt) await this.resyncAgent(session);
      this.emitSession(session);
    }
    return session;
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
      const session = await tx.session.findUniqueOrThrow({ where: { id: sessionId } });
      return this.finishLocked(tx, session, reason, status);
    });
    if (ended) await this.afterEnd(ended, reason);
    return ended;
  }

  private async finishLocked(
    tx: Prisma.TransactionClient,
    session: Session,
    reason: SessionEndReasonValue,
    status: SessionStatus = SessionStatus.ENDED,
  ) {
    let totalCharged = session.totalCharged;
    if (session.payMode === SessionPayMode.CASH) {
      const club = await tx.club.findUniqueOrThrow({
        where: { id: session.clubId },
        select: { cashRounding: true },
      });
      const received = session.cashPrepaidMinutesLeft !== null ? (session.prepaidAmount ?? 0n) : 0n;
      totalCharged = received + roundUpTo(totalCharged - received, club.cashRounding);
    }
    const ended = await tx.session.update({
      where: { id: session.id },
      data: { status, endedAt: this.clock.now(), endReason: reason, totalCharged },
    });
    await tx.pc.updateMany({
      where: { id: session.pcId, status: PcStatus.IN_USE },
      data: {
        status: this.realtime.isAgentOnline(session.pcId) ? PcStatus.IDLE : PcStatus.OFFLINE,
      },
    });
    return ended;
  }

  private async afterEnd(ended: Session, reason: SessionEndReasonValue) {
    this.realtime.toAgent(ended.pcId, ServerToAgentEvent.SessionEnd, {
      sessionId: ended.id,
      reason,
    });
    const pc = await this.prisma.pc.findUniqueOrThrow({ where: { id: ended.pcId } });
    this.emitPc(pc.id, pc.clubId, pc.status, pc.lastSeenAt);
    this.emitSession(ended);
    if (pc.status === PcStatus.IDLE && reason !== SessionEndReason.ClubBlocked) {
      await this.reissueQr(pc.id);
    }
    // Keshbek: hamyon sessiyasida asosiy hisobdan sarflanganining klub belgilagan ulushi
    if (ended.userId) await this.loyalty.cashbackForSession(ended.id);
    void this.notifications.sessionEnded(ended);
  }

  /**
   * Billing: navbatdagi daqiqani yechadi (agar vaqti kelgan bo'lsa).
   * Balans yetmasa — NO_BALANCE, agent uzilgan bo'lsa — AGENT_OFFLINE bilan yopadi.
   */
  async chargeNextMinute(sessionId: string): Promise<ChargeResult> {
    const outcome = await this.prisma.$transaction(async (tx) => {
      const active = await tx.session.findFirst({
        where: { id: sessionId, status: SessionStatus.ACTIVE },
        select: { clubId: true },
      });
      if (!active) return { kind: 'skipped' as const };
      const club = await this.lockClub(tx, active.clubId);
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Session" WHERE "id" = ${sessionId}::uuid AND "status" = 'ACTIVE' FOR UPDATE`;
      if (rows.length === 0) return { kind: 'skipped' as const };
      const s = await tx.session.findUniqueOrThrow({
        where: { id: sessionId },
        include: {
          pc: {
            select: {
              agentKeyHash: true,
              zone: { include: { tariffs: { where: { isActive: true } } } },
            },
          },
        },
      });
      const now = this.clock.now();
      const finish = async (reason: SessionEndReasonValue) => ({
        kind: 'ended' as const,
        session: await this.finishLocked(tx, s, reason),
        reason,
      });
      if (!isClubUsable(clubAccessState(club, now))) return finish(SessionEndReason.ClubBlocked);
      if (s.pausedAt || s.paidUntil.getTime() - now.getTime() > CHARGE_LEAD_MS) {
        return { kind: 'not_due' as const };
      }

      // paidUntil o'tib ketgan (uzilish, server to'xtagani) — agent o'sha paytdan beri qulf edi
      const gapMs = Math.max(0, now.getTime() - s.paidUntil.getTime());
      if (!this.realtime.isAgentOnline(s.pcId)) {
        const overdue = gapMs > OFFLINE_END_MS;
        const booted = now.getTime() - this.bootedAt > BOOT_GRACE_MS;
        return overdue && booted
          ? finish(SessionEndReason.AgentOffline)
          : { kind: 'not_due' as const };
      }
      if (s.prepaidMinutes !== null && s.chargedMinutes >= s.prepaidMinutes) {
        // To'langan vaqt oxirigacha o'ynaladi — oldindan yechish oynasida yopilmaydi
        if (now < s.paidUntil) return { kind: 'not_due' as const };
        return finish(SessionEndReason.PrepaidOver);
      }

      // Navbatdagi daqiqa paidUntil'dan davom etadi; kechikkan tick uchun — hozirdan (qulf oralig'i
      // pul olinmaydi). Tarif o'sha daqiqa boshida amal qiladigani.
      const base = gapMs > 0 ? now : s.paidUntil;
      const minute = s.chargedMinutes + 1;
      const tariff = s.isFree ? null : selectTariff(s.pc.zone.tariffs, base, club.timezone);
      const tariffPrice = tariff
        ? discountedPrice(pricePerMinute(tariff.pricePerHour), s.discountPct)
        : s.pricePerMinute;
      const free = s.freeMinutesLeft > 0 || s.isFree;
      const cashPrepaid = !free && (s.cashPrepaidMinutesLeft ?? 0) > 0;
      const price = free || cashPrepaid ? 0n : tariffPrice;
      let balance = 0n;
      if (s.payMode === SessionPayMode.WALLET) {
        const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId: s.userId! } });
        if (free) {
          balance = wallet.balance + wallet.bonusBalance;
        } else {
          try {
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
          } catch (err) {
            if (!(err instanceof InsufficientFundsException)) throw err;
            return finish(SessionEndReason.NoBalance);
          }
        }
      }
      const updated = await tx.session.update({
        where: { id: s.id },
        data: {
          chargedMinutes: minute,
          paidUntil: new Date(base.getTime() + MINUTE_MS),
          totalCharged: { increment: price },
          // Qulf turgan oraliq o'ynalgan vaqtga qo'shilmaydi.
          ...(gapMs > 0 && { pausedMs: { increment: gapMs } }),
          pricePerMinute: tariffPrice,
          tariffId: tariff?.id ?? s.tariffId,
          ...(s.freeMinutesLeft > 0 && { freeMinutesLeft: { decrement: 1 } }),
          ...(cashPrepaid && { cashPrepaidMinutesLeft: { decrement: 1 } }),
        },
      });
      return {
        kind: 'charged' as const,
        session: updated,
        balance,
        agentKeyHash: s.pc.agentKeyHash ?? '',
      };
    });

    if (outcome.kind === 'ended') await this.afterEnd(outcome.session, outcome.reason);
    if (outcome.kind === 'charged') {
      await this.afterCharge(outcome.session, outcome.balance, outcome.agentKeyHash);
    }
    return outcome.kind;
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
            glavniyLinkedAt: true,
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
    // Glavniy QR'ni faqat bo'sh va yoniq kompyuter uchun oladi; bandlikni startda o'zi tekshiradi
    const remote = pc.club.glavniyLinkedAt !== null;
    const online = remote ? this.remote.isOnline(pc.clubId) : this.realtime.isAgentOnline(pcId);
    return {
      pc: remote ? { ...pc, status: PcStatus.IDLE } : pc,
      tariff,
      perMinute: tariff ? pricePerMinute(tariff.pricePerHour) : 0n,
      online,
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
    if (claim.status === 'new') {
      await this.reissueQr(claim.pcId);
      const pc = await this.prisma.pc.findUnique({
        where: { id: claim.pcId },
        select: { clubId: true, club: { select: { glavniyLinkedAt: true } } },
      });
      if (pc?.club.glavniyLinkedAt) this.remote.refreshQr(pc.clubId, claim.pcId);
    }
    return claim.pcId;
  }

  /** Faqat bo'sh PC'ga: band (sessiya, pauza, texnik) kompyuter ekraniga QR hech qachon bormaydi. */
  async reissueQr(pcId: string): Promise<void> {
    if (!this.qr.enabled || !this.realtime.isAgentOnline(pcId)) return;
    try {
      const pc = await this.prisma.pc.findUnique({ where: { id: pcId }, select: { status: true } });
      if (pc?.status !== PcStatus.IDLE) return;
      const active = await this.prisma.session.findFirst({
        where: { pcId, status: SessionStatus.ACTIVE },
        select: { id: true },
      });
      if (active) return;
      const token = await this.qr.issue(pcId);
      if (token) this.realtime.toAgent(pcId, ServerToAgentEvent.QrToken, token);
    } catch (err) {
      this.logger.error('QR qayta berilmadi: ' + String(err));
    }
  }

  /** Barcha bo'sh kompyuterlar QR'i (muddati tugashidan oldin, internet qaytganda) */
  async rotateIdleQr(): Promise<void> {
    const online = this.realtime.onlinePcIds();
    if (!this.qr.enabled || online.length === 0) return;
    const idle = await this.prisma.pc.findMany({
      where: { id: { in: online }, status: PcStatus.IDLE },
      select: { id: true },
    });
    for (const pc of idle) await this.reissueQr(pc.id);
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
      online: this.realtime.isAgentOnline(pcId),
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
