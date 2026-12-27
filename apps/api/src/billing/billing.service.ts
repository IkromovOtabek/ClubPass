import { Injectable, Logger } from '@nestjs/common';
import { ClubStatus, SessionStatus } from '@prisma/client';
import { BookingsService } from '../bookings/bookings.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { CHARGE_LEAD_MS, SessionsService, type ChargeResult } from '../sessions/sessions.service';

const BATCH = 500;

/** Faol sessiyalardan daqiqalik yechim. Hisob faqat serverda (agentga ishonilmaydi). */
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly clock: ClockService,
    private readonly bookings: BookingsService,
    private readonly loyalty: LoyaltyService,
  ) {}

  /** Vaqti kelgan barcha sessiyalarni qayta ishlaydi. Har bir sessiya alohida tranzaksiyada. */
  async processDue(): Promise<Record<ChargeResult, number>> {
    const stats: Record<ChargeResult, number> = { charged: 0, not_due: 0, ended: 0, skipped: 0 };
    const now = this.clock.now();
    const dueBefore = new Date(now.getTime() + CHARGE_LEAD_MS);
    const due = await this.prisma.session.findMany({
      where: {
        status: SessionStatus.ACTIVE,
        // Glavniy yuborgan sessiyani glavniyning o'zi hisoblaydi va yopadi
        club: { glavniyLinkedAt: null },
        OR: [
          { pausedAt: null, paidUntil: { lte: dueBefore } },
          { club: { status: ClubStatus.SUSPENDED } },
          { club: { status: ClubStatus.TRIAL, trialEndsAt: { lte: now } } },
        ],
      },
      orderBy: { paidUntil: 'asc' },
      select: { id: true },
      take: BATCH,
    });
    for (const { id } of due) {
      try {
        stats[await this.sessions.chargeNextMinute(id)]++;
      } catch (err) {
        this.logger.error('Sessiya ' + id + ' billing xatosi: ' + String(err));
      }
    }
    // Ushlab turish oynasi o'tgan bronlar — "kelmadi"; tug'ilgan kun bonuslari (10 daqiqada bir)
    try {
      await this.bookings.expireDue();
      await this.loyalty.processBirthdays();
    } catch (err) {
      this.logger.error('Bron/bonus tekshiruvi bajarilmadi: ' + String(err));
    }
    return stats;
  }
}
