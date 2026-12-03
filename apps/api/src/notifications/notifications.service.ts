import { Global, Injectable, Logger, Module } from '@nestjs/common';
import type { Session } from '@prisma/client';
import type { SessionEndReasonValue } from '@clubpass/shared';
import { botText } from '../bot/bot.messages';
import { BotModule, BotService } from '../bot/bot.service';
import { PrismaService } from '../prisma/prisma.service';

/** Mijozga Telegram xabarnomalari. Xatolar billing oqimini to'xtatmaydi (faqat log). */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly bot: BotService,
  ) {}

  async lowBalance(userId: string, minutesLeft: number, balance: bigint): Promise<void> {
    await this.safe(async () => {
      const user = await this.prisma.user.findUnique({ where: { id: userId } });
      if (user?.telegramId) {
        await this.bot.send(user.telegramId, botText.lowBalance(minutesLeft, balance.toString()));
      }
    });
  }

  async topup(
    userId: string,
    amount: bigint,
    source: 'CASH' | 'CLICK' | 'PAYME' = 'CASH',
  ): Promise<void> {
    await this.safe(async () => {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { telegramId: true, wallet: { select: { balance: true } } },
      });
      if (user?.telegramId) {
        await this.bot.send(
          user.telegramId,
          botText.topup(amount.toString(), (user.wallet?.balance ?? 0n).toString(), source),
        );
      }
    });
  }

  async sessionEnded(session: Session): Promise<void> {
    await this.safe(async () => {
      const s = await this.prisma.session.findUnique({
        where: { id: session.id },
        include: {
          pc: { select: { number: true } },
          club: { select: { name: true } },
          user: { select: { telegramId: true, wallet: { select: { balance: true } } } },
        },
      });
      // Naqd sessiyada mijoz akkaunti yo'q
      if (!s?.user?.telegramId) return;
      await this.bot.send(
        s.user.telegramId,
        botText.sessionEnded({
          reason: s.endReason as SessionEndReasonValue,
          pcNumber: s.pc.number,
          clubName: s.club.name,
          minutes: s.chargedMinutes,
          total: s.totalCharged.toString(),
          balance: (s.user.wallet?.balance ?? 0n).toString(),
        }),
      );
    });
  }

  /** Bron yaratildi / bekor qilindi / kelmadi (faqat Mini App bronlari — Telegram foydalanuvchisi bor). */
  async booking(
    bookingId: string,
    kind: 'created' | 'cancelled' | 'noShow',
    refunded = false,
  ): Promise<void> {
    await this.safe(async () => {
      const b = await this.prisma.booking.findUnique({
        where: { id: bookingId },
        include: {
          pc: { select: { number: true } },
          club: { select: { name: true, timezone: true } },
          user: { select: { telegramId: true } },
        },
      });
      if (!b?.user?.telegramId) return;
      const fmt = (d: Date, withDate: boolean) =>
        new Intl.DateTimeFormat('ru-RU', {
          timeZone: b.club.timezone,
          ...(withDate && { day: '2-digit', month: '2-digit' }),
          hour: '2-digit',
          minute: '2-digit',
        }).format(d);
      await this.bot.send(
        b.user.telegramId,
        botText.booking({
          kind,
          clubName: b.club.name,
          pcNumber: b.pc.number,
          when: fmt(b.startsAt, true) + '–' + fmt(b.endsAt, false),
          deposit: b.deposit.toString(),
          refunded,
        }),
      );
    });
  }

  /** Xodim chatda javob berdi */
  async chatReply(userId: string, clubId: string, body: string): Promise<void> {
    await this.safe(async () => {
      const [user, club] = await Promise.all([
        this.prisma.user.findUnique({ where: { id: userId } }),
        this.prisma.club.findUnique({ where: { id: clubId }, select: { name: true } }),
      ]);
      if (user?.telegramId && club) {
        await this.bot.send(user.telegramId, botText.chatReply(club.name, body));
      }
    });
  }

  async birthday(userId: string, clubName: string, amount: bigint): Promise<void> {
    await this.safe(async () => {
      const user = await this.prisma.user.findUnique({ where: { id: userId } });
      if (user?.telegramId) {
        await this.bot.send(user.telegramId, botText.birthday(clubName, amount.toString()));
      }
    });
  }

  private async safe(fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      this.logger.warn('Xabarnoma yuborilmadi: ' + String(err));
    }
  }
}

@Global()
@Module({
  imports: [BotModule],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
