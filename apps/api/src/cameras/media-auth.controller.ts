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
    if (!parsed.success || !(await this.cameras.authorizeMedia(parsed.data))) {
      throw new UnauthorizedException();
    }
    return { ok: true };
  }
}
