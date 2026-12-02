import { Injectable, Logger } from '@nestjs/common';
import { SessionStatus } from '@prisma/client';
import { BookingsService } from '../bookings/bookings.service';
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
  ) {}

  /** Vaqti kelgan barcha sessiyalarni qayta ishlaydi. Har bir sessiya alohida tranzaksiyada. */
  async processDue(): Promise<Record<ChargeResult, number>> {
    const stats: Record<ChargeResult, number> = { charged: 0, not_due: 0, ended: 0, skipped: 0 };
    const dueBefore = new Date(this.clock.now().getTime() + CHARGE_LEAD_MS);
    const due = await this.prisma.session.findMany({
      where: { status: SessionStatus.ACTIVE, paidUntil: { lte: dueBefore } },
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
    // Ushlab turish oynasi o'tgan bronlar — "kelmadi"
    try {
      await this.bookings.expireDue();
    } catch (err) {
      this.logger.error('Bronlar muddati tekshirilmadi: ' + String(err));
    }
    return stats;
  }
}
