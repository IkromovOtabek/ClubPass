import { Controller, Get, Headers, Redirect } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiTags } from '@nestjs/swagger';
import type { Env } from '../config/env';

export type MobilePlatform = 'ios' | 'android' | 'other';

/** User-Agent bo'yicha telefon turi (iPadOS 13+ o'zini Macintosh deb ko'rsatadi — "Mobile" belgisi bilan ajratiladi). */
export function detectPlatform(userAgent: string | undefined): MobilePlatform {
  const ua = userAgent ?? '';
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && /mobile/i.test(ua))) return 'ios';
  return 'other';
}

/**
 * Kompyuter qulf ekranidagi "ilovani yuklab olish" QR kodi shu manzilga olib keladi:
 * iPhone — App Store, Android — Play Market. Havola berilmagan bo'lsa — Telegram bot.
 */
@ApiTags('app')
@Controller('app')
export class AppLinksController {
  constructor(private readonly config: ConfigService<Env, true>) {}

  @Get('download')
  @Redirect()
  download(@Headers('user-agent') userAgent?: string) {
    const ios = this.config.get('APP_IOS_URL', { infer: true });
    const android = this.config.get('APP_ANDROID_URL', { infer: true });
    const bot = `https://t.me/${this.config.get('TELEGRAM_BOT_USERNAME', { infer: true })}`;
    const platform = detectPlatform(userAgent);
    const url =
      platform === 'ios'
        ? (ios ?? bot)
        : platform === 'android'
          ? (android ?? bot)
          : (android ?? ios ?? bot);
    return { url, statusCode: 302 };
  }
}
