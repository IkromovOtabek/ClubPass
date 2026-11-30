import { Global, Injectable, Logger, Module } from '@nestjs/common';

/**
 * Mijozga xabarnomalar. Hozircha log; Bosqich 3'da Telegram bot (grammY) orqali yuboriladi.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  async lowBalance(userId: string, minutesLeft: number): Promise<void> {
    this.logger.log('Ogohlantirish: user=' + userId + ', ' + minutesLeft + ' daqiqa qoldi');
  }

  async sessionEnded(userId: string, reason: string): Promise<void> {
    this.logger.log('Sessiya tugadi: user=' + userId + ', sabab=' + reason);
  }
}

@Global()
@Module({ providers: [NotificationsService], exports: [NotificationsService] })
export class NotificationsModule {}
