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
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
  glavniyClaimSchema,
  linkCloudSchema,
  syncPushSchema,
  type GlavniyClaimInput,
  type LinkCloudInput,
  type SyncPushInput,
} from '@clubpass/shared';
import { authThrottleLimit } from '../auth/auth.controller';
import { AdminAuth, MANAGERS } from '../auth/decorators';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { CloudLinkService } from './cloud-link.service';
import { GlavniyAllowed } from './glavniy-allowed.decorator';
import { GlavniyService } from './glavniy.service';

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
  constructor(private readonly glavniy: GlavniyService) {}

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
