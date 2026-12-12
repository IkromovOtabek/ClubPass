import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ClubStatus, LedgerAccount, LedgerType, Prisma } from '@prisma/client';
import {
  BIRTHDAY_ACTIVE_DAYS,
  type CreatePromoInput,
  type UpdatePromoInput,
} from '@clubpass/shared';
import { ClockService } from '../infra/infra.module';
import { lockActiveClubWalletFunding, spendClubWalletFunding } from '../customers/club-wallet-funding';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { WalletService, type LedgerOp } from '../wallet/wallet.service';

const DAY_MS = 86_400_000;
/** Tug'ilgan kunlar shunchadan tez-tez tekshirilmaydi (billing tick har necha soniyada) */
const BIRTHDAY_CHECK_INTERVAL_MS = 10 * 60_000;

/**
 * Bonus balansni to'ldiradigan hamma narsa: keshbek (sessiya/bar, faqat asosiy hisobdan
 * sarflangan qismidan), promo-kod (bir mijozga bir marta) va tug'ilgan kun sovg'asi.
 * Bonus umumiy — barcha klublarda ishlaydi; ledger'dagi `clubId` qaysi klub berganini saqlaydi.
 */
@Injectable()
export class LoyaltyService {
  private readonly logger = new Logger(LoyaltyService.name);
  private lastBirthdayCheck = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly wallets: WalletService,
    private readonly clock: ClockService,
    private readonly notifications: NotificationsService,
  ) {}

  // ------------------------------------------------------------------ Keshbek

  /** Hamyon sessiyasi tugaganda. Xato sessiya yopilishini to'xtatmaydi. */
  async cashbackForSession(sessionId: string): Promise<bigint> {
    return this.safeCashback('session', sessionId, LedgerType.SESSION_CHARGE);
  }

  /** Hamyondan to'langan buyurtma yetkazilganda. */
  async cashbackForOrder(orderId: string): Promise<bigint> {
    return this.safeCashback('order', orderId, LedgerType.ORDER_CHARGE);
  }

  private async safeCashback(kind: string, refId: string, type: LedgerType): Promise<bigint> {
    try {
      return await this.cashback(kind, refId, type);
    } catch (err) {
      this.logger.error('Keshbek yozilmadi (' + kind + ' ' + refId + '): ' + String(err));
      return 0n;
    }
  }

  private async cashback(kind: string, refId: string, type: LedgerType): Promise<bigint> {
    const charges = await this.prisma.ledgerEntry.findMany({
      where: { refId, type, account: LedgerAccount.MAIN },
      select: { amount: true, walletId: true, clubId: true },
    });
    if (charges.length === 0) return 0n;
    const { walletId, clubId } = charges[0]!;
    if (!clubId) return 0n;
    const club = await this.prisma.club.findUnique({
      where: { id: clubId },
      select: { cashbackBps: true, status: true },
    });
    if (!club || club.status !== ClubStatus.ACTIVE || club.cashbackBps <= 0) return 0n;
    const spent = -charges.reduce((sum, c) => sum + c.amount, 0n);
    const amount = (spent * BigInt(club.cashbackBps)) / 10_000n;
    if (amount <= 0n) return 0n;
    return await this.creditBonus({
      walletId,
      amount,
      type: LedgerType.CASHBACK,
      account: LedgerAccount.BONUS,
      refId,
      clubId,
      idempotencyKey: 'cashback:' + kind + ':' + refId,
    }) ? amount : 0n;
  }

  private async creditBonus(op: LedgerOp & { clubId: string; idempotencyKey: string }) {
    return this.prisma.$transaction(async (tx) => {
      const available = await lockActiveClubWalletFunding(tx, op.clubId);
      if (available < op.amount || await tx.ledgerEntry.count({
        where: { idempotencyKey: op.idempotencyKey },
      })) return false;
      await spendClubWalletFunding(tx, op.clubId, op.amount);
      await this.wallets.credit(op, tx);
      return true;
    });
  }

  // ------------------------------------------------------------------ Promo-kod

  /** Mijoz promo-kodni kiritadi: bonus darhol tushadi. */
  async redeemPromo(userId: string, code: string) {
    const now = this.clock.now();
    const promo = await this.prisma.promoCode.findUnique({
      where: { code },
      include: { club: { select: { status: true, name: true } } },
    });
    // Mavjud emas / nofaol / muddati — bir xil javob (kodlarni taxmin qilishni qiyinlashtiradi)
    const invalid = new NotFoundException("Promo-kod topilmadi yoki muddati o'tgan");
    if (
      !promo ||
      !promo.isActive ||
      (promo.validFrom && promo.validFrom > now) ||
      (promo.validTo && promo.validTo <= now) ||
      promo.club.status !== ClubStatus.ACTIVE
    ) {
      throw invalid;
    }
    const wallet = await this.wallets.getByUserId(userId);
    try {
      const entry = await this.prisma.$transaction(async (tx) => {
        // Limitni atomik tekshirish: usedCount < maxUses bo'lsagina oshadi
        const bumped = await tx.$executeRaw`
          UPDATE "PromoCode" SET "usedCount" = "usedCount" + 1, "updatedAt" = NOW()
          WHERE "id" = ${promo.id}::uuid AND ("maxUses" IS NULL OR "usedCount" < "maxUses")`;
        if (bumped !== 1) throw new ConflictException('Promo-kod limiti tugagan');
        await tx.promoRedemption.create({ data: { promoId: promo.id, userId } });
        await lockActiveClubWalletFunding(tx, promo.clubId);
        await spendClubWalletFunding(tx, promo.clubId, promo.amount);
        return this.wallets.credit(
          {
            walletId: wallet.id,
            amount: promo.amount,
            type: LedgerType.PROMO_BONUS,
            account: LedgerAccount.BONUS,
            refId: promo.id,
            clubId: promo.clubId,
            idempotencyKey: 'promo:' + promo.id + ':' + userId,
          },
          tx,
        );
      });
      return { amount: promo.amount, bonusBalance: entry.balanceAfter, clubName: promo.club.name };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('Bu promo-kodni allaqachon ishlatgansiz');
      }
      throw err;
    }
  }

  listPromos(clubId: string) {
    return this.prisma.promoCode.findMany({ where: { clubId }, orderBy: { createdAt: 'desc' } });
  }

  async createPromo(clubId: string, input: CreatePromoInput) {
    try {
      return await this.prisma.promoCode.create({
        data: {
          clubId,
          code: input.code,
          amount: input.amount,
          maxUses: input.maxUses ?? null,
          validFrom: input.validFrom ? new Date(input.validFrom) : null,
          validTo: input.validTo ? new Date(input.validTo) : null,
          isActive: input.isActive ?? true,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('Bu kod band — boshqasini tanlang');
      }
      throw err;
    }
  }

  async updatePromo(clubId: string, promoId: string, input: UpdatePromoInput) {
    await this.ownPromo(clubId, promoId);
    return this.prisma.promoCode.update({
      where: { id: promoId },
      data: {
        ...(input.amount !== undefined && { amount: input.amount }),
        ...(input.maxUses !== undefined && { maxUses: input.maxUses }),
        ...(input.isActive !== undefined && { isActive: input.isActive }),
        ...(input.validFrom !== undefined && {
          validFrom: input.validFrom ? new Date(input.validFrom) : null,
        }),
        ...(input.validTo !== undefined && {
          validTo: input.validTo ? new Date(input.validTo) : null,
        }),
      },
    });
  }

  /** Ishlatilgan kod o'chirilmaydi — nofaol qilinadi (hisob tarixi saqlanadi). */
  async removePromo(clubId: string, promoId: string): Promise<void> {
    const promo = await this.ownPromo(clubId, promoId);
    if (promo.usedCount > 0) {
      await this.prisma.promoCode.update({ where: { id: promoId }, data: { isActive: false } });
    } else {
      await this.prisma.promoCode.delete({ where: { id: promoId } });
    }
  }

  private async ownPromo(clubId: string, promoId: string) {
    const promo = await this.prisma.promoCode.findFirst({ where: { id: promoId, clubId } });
    if (!promo) throw new NotFoundException('Promo-kod topilmadi');
    return promo;
  }

  // ------------------------------------------------------------------ Tug'ilgan kun

  /** Sana bir marta kiritiladi (keyin faqat klub orqali o'zgartiriladi) — sovg'ani suiiste'mol qilmaslik uchun. */
  async setBirthDate(userId: string, birthDate: string) {
    const r = await this.prisma.user.updateMany({
      where: { id: userId, birthDate: null },
      data: { birthDate: new Date(birthDate + 'T00:00:00Z') },
    });
    if (r.count !== 1) throw new ConflictException('Tug‘ilgan kun allaqachon kiritilgan');
    return { birthDate };
  }

  /**
   * Billing tick'dan chaqiriladi (10 daqiqada bir marta): bugun (klub vaqtida) tug'ilgan kuni
   * bo'lgan va oxirgi 90 kunda shu klubda o'ynagan mijozlarga klubning sovg'a bonusi.
   * Har klub-mijoz-yil uchun bir marta (`birthday:<club>:<user>:<yil>` kaliti).
   */
  async processBirthdays(opts: { force?: boolean } = {}): Promise<number> {
    const nowMs = this.clock.now().getTime();
    if (!opts.force && nowMs - this.lastBirthdayCheck < BIRTHDAY_CHECK_INTERVAL_MS) return 0;
    this.lastBirthdayCheck = nowMs;
    const now = new Date(nowMs);
    const clubs = await this.prisma.club.findMany({
      where: { birthdayBonus: { gt: 0n }, status: ClubStatus.ACTIVE },
      select: {
        id: true,
        name: true,
        timezone: true,
        birthdayBonus: true,
      },
    });
    let given = 0;
    for (const club of clubs) {
      const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: club.timezone })
        .format(now)
        .split('-')
        .map(Number) as [number, number, number];
      const since = new Date(nowMs - BIRTHDAY_ACTIVE_DAYS * DAY_MS);
      const users = await this.prisma.$queryRaw<{ id: string; walletId: string }[]>`
        SELECT u."id", w."id" AS "walletId"
        FROM "User" u JOIN "Wallet" w ON w."userId" = u."id"
        WHERE u."birthDate" IS NOT NULL
          AND EXTRACT(MONTH FROM u."birthDate") = ${m}
          AND EXTRACT(DAY FROM u."birthDate") = ${d}
          AND EXISTS (
            SELECT 1 FROM "Session" s
            WHERE s."userId" = u."id" AND s."clubId" = ${club.id}::uuid AND s."startedAt" >= ${since}
          )`;
      for (const u of users) {
        const key = 'birthday:' + club.id + ':' + u.id + ':' + y;
        try {
          const credited = await this.creditBonus({
            walletId: u.walletId,
            amount: club.birthdayBonus,
            type: LedgerType.BIRTHDAY_BONUS,
            account: LedgerAccount.BONUS,
            clubId: club.id,
            idempotencyKey: key,
          });
          if (!credited) continue;
          given++;
          void this.notifications.birthday(u.id, club.name, club.birthdayBonus);
        } catch (err) {
          this.logger.error("Tug'ilgan kun bonusi yozilmadi: " + String(err));
        }
      }
    }
    return given;
  }
}
