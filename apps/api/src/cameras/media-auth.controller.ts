import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { mediaAuthRequestSchema } from '@clubpass/shared';
import { ScreenViewService } from '../programs/screen-view.service';
import { timingSafeEqual } from 'node:crypto';
import type { Env } from '../config/env';
import { CamerasService } from './cameras.service';

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Media server (MediaMTX, `authMethod: http`) har bir publish/read ulanishini shu yerda tekshiradi.
 * Faqat media server biladigan `?secret=` bilan; 200 — ruxsat, 401 — rad.
 */
@ApiExcludeController()
@Controller('media')
export class MediaAuthController {
  constructor(
    private readonly cameras: CamerasService,
    private readonly screen: ScreenViewService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Post('auth')
  @HttpCode(HttpStatus.OK)
  async auth(@Query('secret') secret: unknown, @Body() body: unknown) {
    const expected = this.config.get('MEDIA_AUTH_SECRET', { infer: true });
    if (!expected || typeof secret !== 'string' || !sameSecret(secret, expected)) {
      throw new UnauthorizedException();
    }
    const parsed = mediaAuthRequestSchema.safeParse(body);
    if (!parsed.success) throw new UnauthorizedException();
    const req = parsed.data;
    // Kompyuter ekrani: scr/<pcId>
    const scr = /^scr\/([0-9a-f-]{36})$/.exec(req.path);
    const ok = scr
      ? await this.screen.authorizeMedia(req.action, scr[1]!, req.user, [
          req.password,
          req.token,
          new URLSearchParams(req.query).get('token') ?? '',
        ])
      : await this.cameras.authorizeMedia(req);
    if (!ok) throw new UnauthorizedException();
    return { ok: true };
  }
}
