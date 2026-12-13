import { Controller, Get, Headers, NotFoundException, Redirect, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiTags } from '@nestjs/swagger';
import {
  AGENT_CONNECTOR_FILE_NAME,
  AGENT_DOWNLOAD_FILE_NAME,
  type AgentDownloadInfo,
} from '@clubpass/shared';
import type { Response } from 'express';
import type { Env } from '../config/env';
import { agentConnectorPath, agentSource } from './agent-file';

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

  /** Admin panel: agent arxivi bormi (tugmani ko'rsatish/o'chirish uchun). Ochiq — sir yo'q. */
  @Get('agent')
  agentInfo(): AgentDownloadInfo {
    const src = this.agentSource();
    return {
      available: src !== null,
      fileName: AGENT_DOWNLOAD_FILE_NAME,
      sizeBytes: src?.kind === 'file' ? src.size : null,
      connectorAvailable: this.connectorPath() !== null,
    };
  }

  /** Windows agent arxivi: tashqi havolaga (302) yo'naltiradi yoki serverdagi zip'ni beradi. */
  @Get('agent/download')
  agentDownload(@Res() res: Response): void {
    const src = this.agentSource();
    if (!src) throw new NotFoundException('Agent arxivi serverga joylanmagan');
    if (src.kind === 'url') return res.redirect(302, src.url);
    res.set('Cache-Control', 'no-store');
    res.download(src.path, AGENT_DOWNLOAD_FILE_NAME);
  }

  /** Logoli ulash exe'si (tokensiz shablon; panel klub tokenini oxiriga yozadi). */
  @Get('agent/connector')
  agentConnector(@Res() res: Response): void {
    const path = this.connectorPath();
    if (!path) throw new NotFoundException('Ulash fayli serverga joylanmagan');
    res.set('Cache-Control', 'no-store');
    res.download(path, AGENT_CONNECTOR_FILE_NAME);
  }

  private connectorPath() {
    return agentConnectorPath({
      AGENT_DOWNLOAD_FILE: this.config.get('AGENT_DOWNLOAD_FILE', { infer: true }),
    });
  }

  private agentSource() {
    return agentSource({
      AGENT_DOWNLOAD_URL: this.config.get('AGENT_DOWNLOAD_URL', { infer: true }),
      AGENT_DOWNLOAD_FILE: this.config.get('AGENT_DOWNLOAD_FILE', { infer: true }),
    });
  }
}
