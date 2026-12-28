import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import {
  glavniyClaimSchema,
  glavniyPollSchema,
  glavniyQrSchema,
  linkCloudSchema,
  syncPushSchema,
  type GlavniyClaimInput,
  type GlavniyPollInput,
  type LinkCloudInput,
  type SyncPushInput,
} from '@clubpass/shared';
import { authThrottleLimit } from '../auth/auth.controller';
import { AdminAuth, MANAGERS } from '../auth/decorators';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import type { Env } from '../config/env';
import { QrTokenService } from '../sessions/qr-token.service';
import { CloudLinkService } from './cloud-link.service';
import { GlavniyAllowed } from './glavniy-allowed.decorator';
import { GlavniyService } from './glavniy.service';
import { RemoteSessionsService } from './remote-sessions.service';

export const GLAVNIY_SECRET_HEADER = 'x-glavniy-secret';

/** Bulut paneli: klubni glavniy kompyuterga bog'lash */
@ApiTags('glavniy')
@GlavniyAllowed()
@Controller('clubs/:clubId/glavniy')
export class ClubGlavniyController {
  constructor(private readonly glavniy: GlavniyService) {}

  @Get()
  @AdminAuth(...MANAGERS)
  status(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.glavniy.status(clubId);
  }

  /** Bir martalik kod: glavniydagi panelga kiritiladi */
  @Post('link-code')
  @AdminAuth('OWNER')
  createCode(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.glavniy.createCode(clubId);
  }

  @Delete()
  @AdminAuth('OWNER')
  unlink(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.glavniy.unlink(clubId);
  }
}

/** Glavniyning o'zi chaqiradi (xodim tokeni yo'q: kod yoki maxfiy kalit bilan) */
@ApiTags('glavniy')
@Controller('glavniy')
export class GlavniySyncController {
  constructor(
    private readonly glavniy: GlavniyService,
    private readonly remote: RemoteSessionsService,
    private readonly qrTokens: QrTokenService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Post('claim')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: () => authThrottleLimit(), ttl: 60_000 } })
  @ApiZodBody(glavniyClaimSchema)
  claim(@Body(new ZodValidationPipe(glavniyClaimSchema)) body: GlavniyClaimInput) {
    return this.glavniy.claim(body);
  }

  @Post('sync')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(syncPushSchema)
  sync(
    @Headers(GLAVNIY_SECRET_HEADER) secret: string | undefined,
    @Body(new ZodValidationPipe(syncPushSchema)) body: SyncPushInput,
  ) {
    return this.glavniy.push(secret, body);
  }

  /** Buyruqlar kanali: glavniy so'rovni ochiq ushlab turadi. `wait=0` — faqat aloqani tekshirish. */
  @Post('poll')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(glavniyPollSchema)
  async poll(
    @Headers(GLAVNIY_SECRET_HEADER) secret: string | undefined,
    @Body(new ZodValidationPipe(glavniyPollSchema)) body: GlavniyPollInput,
    @Query('wait') wait: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const clubId = await this.glavniy.authenticate(secret);
    const commands = await this.remote.poll(
      clubId,
      body,
      (fn) => res.once('close', fn),
      wait === '0' ? 0 : undefined,
    );
    const bot = this.config.get('TELEGRAM_BOT_USERNAME', { infer: true });
    const app = this.config.get('TELEGRAM_MINIAPP_NAME', { infer: true });
    return { commands, miniAppUrl: `https://t.me/${bot}/${app}` };
  }

  /** Bo'sh kompyuter ekrani uchun QR */
  @Post('qr')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(glavniyQrSchema)
  async qr(
    @Headers(GLAVNIY_SECRET_HEADER) secret: string | undefined,
    @Body(new ZodValidationPipe(glavniyQrSchema)) body: { pcId: string },
  ) {
    const clubId = await this.glavniy.authenticate(secret);
    await this.glavniy.assertPc(clubId, body.pcId);
    const token = await this.qrTokens.issue(body.pcId);
    return { ...token, ttlSec: this.config.get('QR_TOKEN_TTL_SEC', { infer: true }) };
  }
}

/** Glavniy: bo'sh serverga bulutdagi klubni ko'chirish (hali hisob yo'q, shuning uchun ochiq) */
@ApiTags('glavniy')
@Controller('local/cloud')
export class CloudLinkController {
  constructor(private readonly link: CloudLinkService) {}

  @Post('link')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: () => authThrottleLimit(), ttl: 60_000 } })
  @ApiZodBody(linkCloudSchema)
  create(@Body(new ZodValidationPipe(linkCloudSchema)) body: LinkCloudInput) {
    return this.link.link(body, null);
  }
}

/** Glavniy: bog'lanish holati va uzilgan klubni qayta ulash */
@ApiTags('glavniy')
@Controller('clubs/:clubId/cloud-link')
export class ClubCloudLinkController {
  constructor(private readonly link: CloudLinkService) {}

  @Get()
  @AdminAuth(...MANAGERS)
  status() {
    return this.link.status();
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @AdminAuth('OWNER')
  @ApiZodBody(linkCloudSchema)
  relink(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(linkCloudSchema)) body: LinkCloudInput,
  ) {
    return this.link.link(body, clubId);
  }
}
