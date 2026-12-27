import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  BookingStatus,
  LedgerType,
  PcStatus,
  Prisma,
  type Booking,
  type Tariff,
} from '@prisma/client';
import {
  BOOKING_FREE_CANCEL_MIN,
  BOOKING_HOLD_MIN,
  BOOKING_MAX_ACTIVE_PER_USER,
  BOOKING_MAX_AHEAD_DAYS,
  clubAccessState,
  isClubUsable,
  type AdminCreateBookingInput,
  type BookingSlotQuery,
} from '@clubpass/shared';
import { ClockService } from '../infra/infra.module';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { selectTariff } from '../sessions/tariff-selection';
import { WalletService } from '../wallet/wallet.service';

type Tx = Prisma.TransactionClient;

const MIN_MS = 60_000;
const DAY_MS = 24 * 60 * MIN_MS;
/** Band qiladigan holatlar: kutilayotgan va boshlangan bron */
const HOLDING: BookingStatus[] = [BookingStatus.BOOKED, BookingStatus.STARTED];

export const bookingInclude = {
  pc: { select: { id: true, number: true, zone: { select: { id: true, name: true } } } },
  club: { select: { id: true, name: true, address: true, timezone: true } },
} as const;

/**
 * Bron: PC tanlash (zonadan bo'shi), depozit (Mini App — hamyondan, admin — depozitsiz),
 * ushlab turish oynasi (`startsAt ± BOOKING_HOLD_MIN`), bekor qilish va "kelmadi".
 * Bir zonadagi bronlar advisory lock bilan ketma-ket yoziladi — ikki marta band qilinmaydi.
 */
@Injectable()
export class BookingsService {
  private readonly logger = new Logger(BookingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly wallets: WalletService,
    private readonly notifications: NotificationsService,
  ) {}

  // ------------------------------------------------------------------ Mini App

  /** Bron qilish mumkin bo'lgan klublar va zonalar (faol klublar). */
  async catalog() {
    const now = this.clock.now();
    const clubs = await this.prisma.club.findMany({
      // Bron glavniyga yetib bormaydi — bunday klublar taklif qilinmaydi
      where: { glavniyLinkedAt: null },
      select: {
        id: true,
        name: true,
        address: true,
        timezone: true,
        status: true,
        trialEndsAt: true,
        bookingDepositMinutes: true,
        zones: {
          select: {
            id: true,
            name: true,
            _count: { select: { pcs: { where: { archivedAt: null } } } },
            tariffs: { where: { isActive: true } },
          },
          orderBy: { name: 'asc' },
        },
      },
      orderBy: { name: 'asc' },
    });
    return clubs
      .filter((c) => isClubUsable(clubAccessState(c, now)))
      .map(({ status: _s, trialEndsAt: _t, zones, ...c }) => ({
        ...c,
        zones: zones
          .filter((z) => z._count.pcs > 0)
          .map((z) => {
            const tariff = selectTariff(z.tariffs, now, c.timezone);
            return {
              id: z.id,
              name: z.name,
              pcCount: z._count.pcs,
              pricePerHour: tariff?.pricePerHour ?? null,
            };
          }),
      }))
      .filter((c) => c.zones.length > 0);
  }

  /** Tanlangan vaqtda bo'sh joy bormi va depozit qancha. */
  async availability(q: BookingSlotQuery) {
    const slot = this.validateSlot(q.startsAt, q.durationMin);
    const zone = await this.loadZone(q.clubId, q.zoneId);
    const free = await this.freePcs(this.prisma, zone.id, slot.startsAt, slot.endsAt);
    return {
      available: free.length > 0,
      freePcs: free.length,
      deposit: this.depositFor(zone, slot.startsAt),
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
    };
  }

  async createForUser(userId: string, input: BookingSlotQuery) {
    const slot = this.validateSlot(input.startsAt, input.durationMin);
    const zone = await this.loadZone(input.clubId, input.zoneId);
    const deposit = this.depositFor(zone, slot.startsAt);
    const wallet = await this.wallets.getByUserId(userId);

    const booking = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'booking-user:' + userId}))`;
      const active = await tx.booking.count({ where: { userId, status: BookingStatus.BOOKED } });
      if (active >= BOOKING_MAX_ACTIVE_PER_USER) {
        throw new ConflictException(
          'Sizda allaqachon ' + BOOKING_MAX_ACTIVE_PER_USER + ' ta faol bron bor',
        );
      }
      await this.lockZone(tx, zone.id);
      const [pc] = await this.freePcs(tx, zone.id, slot.startsAt, slot.endsAt);
      if (!pc) throw new ConflictException("Bu vaqtga bo'sh kompyuter qolmadi");
      const created = await tx.booking.create({
        data: {
          clubId: zone.clubId,
          pcId: pc.id,
          userId,
          startsAt: slot.startsAt,
          endsAt: slot.endsAt,
          deposit,
        },
      });
      if (deposit > 0n) {
        await this.wallets.debit(
          {
            walletId: wallet.id,
            amount: deposit,
            type: LedgerType.BOOKING_DEPOSIT,
            refId: created.id,
            clubId: zone.clubId,
            idempotencyKey: 'booking:' + created.id + ':deposit',
          },
          tx,
        );
      }
      return created;
    });
    void this.notifications.booking(booking.id, 'created');
    return this.get(booking.id);
  }

  listForUser(userId: string) {
    return this.prisma.booking.findMany({
      where: {
        userId,
        OR: [
          { status: BookingStatus.BOOKED },
          { startsAt: { gte: new Date(this.clock.now().getTime() - 7 * DAY_MS) } },
        ],
      },
      include: bookingInclude,
      orderBy: { startsAt: 'desc' },
      take: 20,
    });
  }

  /**
   * Mijoz bekor qiladi: boshlanishiga `BOOKING_FREE_CANCEL_MIN` daqiqadan ko'p qolgan bo'lsa
   * depozit qaytadi, aks holda klubda qoladi.
   */
  async cancelByUser(userId: string, bookingId: string) {
    const b = await this.prisma.booking.findFirst({ where: { id: bookingId, userId } });
    if (!b) throw new NotFoundException('Bron topilmadi');
    const refund =
      b.startsAt.getTime() - this.clock.now().getTime() >= BOOKING_FREE_CANCEL_MIN * MIN_MS;
    await this.cancel(b, refund, 'Mijoz bekor qildi');
    return this.get(b.id);
  }

  // ------------------------------------------------------------------ Admin

  listForClub(clubId: string, date: string | undefined, range: { gte: Date; lt: Date } | null) {
    const now = this.clock.now();
    return this.prisma.booking.findMany({
      where: {
        clubId,
        ...(date && range
          ? { startsAt: { gte: range.gte, lt: range.lt } }
          : {
              status: BookingStatus.BOOKED,
              endsAt: { gte: now },
              startsAt: { lt: new Date(now.getTime() + DAY_MS) },
            }),
      },
      include: {
        ...bookingInclude,
        user: { select: { id: true, firstName: true, phone: true } },
        createdBy: { select: { login: true } },
      },
      orderBy: { startsAt: 'asc' },
    });
  }

  async createByStaff(clubId: string, staffUserId: string, input: AdminCreateBookingInput) {
    const slot = this.validateSlot(input.startsAt, input.durationMin);
    let zoneId = input.zoneId;
    if (input.pcId) {
      const pc = await this.prisma.pc.findFirst({
        where: { id: input.pcId, clubId, archivedAt: null },
      });
      if (!pc) throw new NotFoundException('Kompyuter topilmadi');
      zoneId = pc.zoneId;
    }
    const zone = await this.loadZone(clubId, zoneId!, { checkUsable: false });
    const booking = await this.prisma.$transaction(async (tx) => {
      await this.lockZone(tx, zone.id);
      const free = await this.freePcs(tx, zone.id, slot.startsAt, slot.endsAt);
      const pc = input.pcId ? free.find((p) => p.id === input.pcId) : free[0];
      if (!pc) {
        throw new ConflictException(
          input.pcId ? 'Bu kompyuter shu vaqtga band' : "Bu vaqtga bo'sh kompyuter yo'q",
        );
      }
      return tx.booking.create({
        data: {
          clubId,
          pcId: pc.id,
          customerName: input.customerName,
          customerPhone: input.customerPhone ?? null,
          createdById: staffUserId,
          startsAt: slot.startsAt,
          endsAt: slot.endsAt,
        },
      });
    });
    return this.get(booking.id);
  }

  /** Xodim bekor qiladi — depozit doim qaytadi. */
  async cancelByStaff(clubId: string, bookingId: string, reason?: string) {
    const b = await this.prisma.booking.findFirst({ where: { id: bookingId, clubId } });
    if (!b) throw new NotFoundException('Bron topilmadi');
    await this.cancel(b, true, reason || 'Klub bekor qildi');
    return this.get(b.id);
  }

  // ------------------------------------------------------------------ Sessiya bilan bog'liq

  /** Hozir ushlab turish oynasida bo'lgan bron (`startsAt ± BOOKING_HOLD_MIN`). */
  reservationFor(pcId: string, now = this.clock.now()) {
    return this.prisma.booking.findFirst({
      where: {
        pcId,
        status: BookingStatus.BOOKED,
        startsAt: {
          lte: new Date(now.getTime() + BOOKING_HOLD_MIN * MIN_MS),
          gte: new Date(now.getTime() - BOOKING_HOLD_MIN * MIN_MS),
        },
      },
      orderBy: { startsAt: 'asc' },
    });
  }

  /** Keyingi bron (ogohlantirish uchun): shu PC'da `withinMin` daqiqa ichida boshlanadigan. */
  nextBooking(pcId: string, withinMin: number) {
    const now = this.clock.now();
    return this.prisma.booking.findFirst({
      where: {
        pcId,
        status: BookingStatus.BOOKED,
        startsAt: { gt: now, lte: new Date(now.getTime() + withinMin * MIN_MS) },
      },
      orderBy: { startsAt: 'asc' },
      select: { id: true, startsAt: true },
    });
  }

  /**
   * Bron egasi keldi: bron STARTED, sessiyaga bog'lanadi, depozit hamyonga qaytadi
   * (sessiya oddiy tarifda hisoblanadi). Sessiya ochiladigan tranzaksiya ichida chaqiriladi.
   */
  async consumeForSession(tx: Tx, booking: Booking, sessionId: string): Promise<void> {
    const updated = await tx.booking.updateMany({
      where: { id: booking.id, status: BookingStatus.BOOKED },
      data: { status: BookingStatus.STARTED, sessionId },
    });
    if (updated.count !== 1) throw new ConflictException('Bron allaqachon ishlatilgan');
    await this.refundDeposit(tx, booking);
  }

  /** Oyna tugaganda o'ynagan mijoz yoki foydalanib bo'lmagan joy uchun depozit qaytariladi. */
  async expireDue(): Promise<number> {
    const now = this.clock.now();
    const cutoff = new Date(now.getTime() - BOOKING_HOLD_MIN * MIN_MS);
    const due = await this.prisma.booking.findMany({
      where: { status: BookingStatus.BOOKED, startsAt: { lt: cutoff } },
      orderBy: { startsAt: 'asc' },
      take: 100,
    });
    let n = 0;
    for (const booking of due) {
      const outcome = await this.prisma.$transaction(async (tx) => {
        const holdUntil = new Date(booking.startsAt.getTime() + BOOKING_HOLD_MIN * MIN_MS);
        const session = booking.userId
          ? await tx.session.findFirst({
              where: {
                pcId: booking.pcId,
                userId: booking.userId,
                startedAt: { lte: holdUntil },
                OR: [{ endedAt: null }, { endedAt: { gte: booking.startsAt } }],
              },
              orderBy: { startedAt: 'desc' },
              select: { id: true },
            })
          : null;
        const pc = await tx.pc.findUniqueOrThrow({
          where: { id: booking.pcId },
          select: {
            status: true,
            club: { select: { status: true, trialEndsAt: true } },
          },
        });
        const occupied =
          !session &&
          (await tx.session.findFirst({
            where: {
              pcId: booking.pcId,
              startedAt: { lte: booking.startsAt },
              OR: [{ endedAt: null }, { endedAt: { gte: holdUntil } }],
            },
            select: { id: true },
          }));
        const unavailable =
          occupied ||
          pc.status === PcStatus.OFFLINE ||
          pc.status === PcStatus.MAINTENANCE ||
          !isClubUsable(clubAccessState(pc.club, now));
        const status = session
          ? BookingStatus.STARTED
          : unavailable
            ? BookingStatus.CANCELLED
            : BookingStatus.NO_SHOW;
        const result = await tx.booking.updateMany({
          where: { id: booking.id, status: BookingStatus.BOOKED },
          data: {
            status,
            ...(session && { sessionId: session.id }),
            ...(status === BookingStatus.CANCELLED && {
              cancelReason: "Kompyuterdan foydalanib bo'lmadi",
            }),
          },
        });
        if (!result.count) return null;
        if (status !== BookingStatus.NO_SHOW) await this.refundDeposit(tx, booking);
        return status;
      });
      if (outcome) {
        n++;
        if (outcome === BookingStatus.NO_SHOW)
          void this.notifications.booking(booking.id, 'noShow');
        if (outcome === BookingStatus.CANCELLED) {
          void this.notifications.booking(booking.id, 'cancelled', true);
        }
      }
    }
    return n;
  }

  // ------------------------------------------------------------------ Yordamchi

  private get(id: string) {
    return this.prisma.booking.findUniqueOrThrow({ where: { id }, include: bookingInclude });
  }

  private async cancel(b: Booking, refund: boolean, reason: string): Promise<void> {
    if (b.status !== BookingStatus.BOOKED) {
      throw new ConflictException('Faqat kutilayotgan bronni bekor qilish mumkin');
    }
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.booking.updateMany({
        where: { id: b.id, status: BookingStatus.BOOKED },
        data: { status: BookingStatus.CANCELLED, cancelReason: reason },
      });
      if (r.count !== 1) throw new ConflictException('Bron holati o‘zgargan');
      if (refund) await this.refundDeposit(tx, b);
    });
    void this.notifications.booking(b.id, 'cancelled', refund);
  }

  private async refundDeposit(tx: Tx, b: Booking): Promise<void> {
    if (b.deposit <= 0n || !b.userId) return;
    const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId: b.userId } });
    await this.wallets.credit(
      {
        walletId: wallet.id,
        amount: b.deposit,
        type: LedgerType.BOOKING_REFUND,
        refId: b.id,
        clubId: b.clubId,
        idempotencyKey: 'booking:' + b.id + ':refund',
      },
      tx,
    );
  }

  /** Vaqt: kelajakda (hozirdan oldin emas), `BOOKING_MAX_AHEAD_DAYS` ichida. */
  private validateSlot(startsAtIso: string, durationMin: number): { startsAt: Date; endsAt: Date } {
    const startsAt = new Date(startsAtIso);
    const now = this.clock.now();
    if (startsAt.getTime() < now.getTime() - MIN_MS) {
      throw new BadRequestException("O'tgan vaqtga bron qilib bo'lmaydi");
    }
    if (startsAt.getTime() > now.getTime() + BOOKING_MAX_AHEAD_DAYS * DAY_MS) {
      throw new BadRequestException(
        'Ko‘pi bilan ' + BOOKING_MAX_AHEAD_DAYS + ' kun oldinga bron qilish mumkin',
      );
    }
    return { startsAt, endsAt: new Date(startsAt.getTime() + durationMin * MIN_MS) };
  }

  private async loadZone(clubId: string, zoneId: string, opts: { checkUsable?: boolean } = {}) {
    const zone = await this.prisma.zone.findFirst({
      where: { id: zoneId, clubId },
      include: {
        club: {
          select: {
            status: true,
            trialEndsAt: true,
            glavniyLinkedAt: true,
            timezone: true,
            bookingDepositMinutes: true,
          },
        },
        tariffs: { where: { isActive: true } },
      },
    });
    if (!zone) throw new NotFoundException('Zona topilmadi');
    if (opts.checkUsable !== false && !isClubUsable(clubAccessState(zone.club, this.clock.now()))) {
      throw new ForbiddenException("Klub vaqtincha xizmat ko'rsatmaydi");
    }
    if (zone.club.glavniyLinkedAt) {
      throw new ForbiddenException('Bu klubda hozircha onlayn bron yo‘q');
    }
    return zone;
  }

  /** Depozit: bron boshlanishida amal qiladigan tarif bo'yicha klub sozlamasidagi daqiqalar narxi. */
  private depositFor(
    zone: { tariffs: Tariff[]; club: { timezone: string; bookingDepositMinutes: number } },
    startsAt: Date,
  ): bigint {
    const tariff = selectTariff(zone.tariffs, startsAt, zone.club.timezone);
    if (!tariff) throw new ConflictException("Bu zonada shu vaqtga tarif yo'q");
    // Soatlik narxdan, butun so'mga (100 tiyin) yuqoriga yaxlitlanadi: 60 daq × 10 000/soat = 10 000
    const raw = (tariff.pricePerHour * BigInt(zone.club.bookingDepositMinutes) + 59n) / 60n;
    return ((raw + 99n) / 100n) * 100n;
  }

  private async lockZone(tx: Tx, zoneId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'booking-zone:' + zoneId}))`;
  }

  /**
   * Zonadagi bo'sh PC'lar (raqam bo'yicha): texnik rejimda emas, shu oraliqqa kesishadigan
   * BOOKED/STARTED broni yo'q. Yaqin bron (1 soat ichida) uchun hozir band PC'lar oxiriga qo'yiladi.
   */
  private async freePcs(db: Tx | PrismaService, zoneId: string, startsAt: Date, endsAt: Date) {
    const pcs = await db.pc.findMany({
      where: {
        zoneId,
        archivedAt: null,
        status: { not: PcStatus.MAINTENANCE },
        bookings: {
          none: {
            status: { in: HOLDING },
            startsAt: { lt: endsAt },
            endsAt: { gt: startsAt },
          },
        },
      },
      select: { id: true, number: true, status: true },
      orderBy: { number: 'asc' },
    });
    const soon = startsAt.getTime() - this.clock.now().getTime() < 60 * MIN_MS;
    if (!soon) return pcs;
    return [...pcs].sort(
      (a, b) => Number(a.status === PcStatus.IN_USE) - Number(b.status === PcStatus.IN_USE),
    );
  }
}
