import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { User } from '@prisma/client';
import {
  googleLoginSchema,
  refreshTokenSchema,
  telegramLoginPollSchema,
  telegramLoginStartSchema,
  type GoogleLoginInput,
  type RefreshTokenInput,
  type TelegramLoginPollInput,
  type TelegramLoginStartInput,
} from '@clubpass/shared';
import { ApiZodBody, ZodValidationPipe } from '../../common/zod';
import { CurrentTgUser, TelegramAuth } from '../decorators';
import { CustomerAuthService, customerProfile } from './customer-auth.service';
import { TelegramLoginService } from './telegram-login.service';

/** Mobil ilova: kirish va ro'yxatdan o'tish (Google, Telegram bot), tokenlarni yangilash. */
@ApiTags('customer-auth')
@Controller('auth/customer')
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 20, ttl: 60_000 } })
export class CustomerAuthController {
  constructor(
    private readonly auth: CustomerAuthService,
    private readonly telegram: TelegramLoginService,
  ) {}

  @Post('google')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(googleLoginSchema)
  google(@Body(new ZodValidationPipe(googleLoginSchema)) body: GoogleLoginInput) {
    return this.auth.loginWithGoogle(body.idToken);
  }

  @Post('telegram/start')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(telegramLoginStartSchema)
  telegramStart(
    @Body(new ZodValidationPipe(telegramLoginStartSchema)) body: TelegramLoginStartInput,
  ) {
    return this.telegram.start(body.device);
  }

  /** Ilova har ~2 s so'raydi — shuning uchun chegara kengroq */
  @Post('telegram/poll')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 90, ttl: 60_000 } })
  @ApiZodBody(telegramLoginPollSchema)
  telegramPoll(@Body(new ZodValidationPipe(telegramLoginPollSchema)) body: TelegramLoginPollInput) {
    return this.telegram.poll(body.loginId, body.secret);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiZodBody(refreshTokenSchema)
  refresh(@Body(new ZodValidationPipe(refreshTokenSchema)) body: RefreshTokenInput) {
    return this.auth.refresh(body.refreshToken);
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(refreshTokenSchema)
  async logout(@Body(new ZodValidationPipe(refreshTokenSchema)) body: RefreshTokenInput) {
    await this.auth.tokens.revoke(body.refreshToken);
  }
}

/** Kirgan mijoz: profil, Google/Telegram'ni ulash, barcha qurilmalardan chiqish. */
@ApiTags('customer-auth')
@Controller('me/account')
@TelegramAuth()
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 60, ttl: 60_000 } })
export class CustomerAccountController {
  constructor(
    private readonly auth: CustomerAuthService,
    private readonly telegram: TelegramLoginService,
  ) {}

  @Get()
  profile(@CurrentTgUser() user: User) {
    return customerProfile(user);
  }

  @Post('link/google')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(googleLoginSchema)
  linkGoogle(
    @CurrentTgUser() user: User,
    @Body(new ZodValidationPipe(googleLoginSchema)) body: GoogleLoginInput,
  ) {
    return this.auth.linkGoogle(user, body.idToken);
  }

  @Post('link/telegram/start')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(telegramLoginStartSchema)
  linkTelegramStart(
    @CurrentTgUser() user: User,
    @Body(new ZodValidationPipe(telegramLoginStartSchema)) body: TelegramLoginStartInput,
  ) {
    return this.telegram.start(body.device, user.id);
  }

  @Post('link/telegram/poll')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 90, ttl: 60_000 } })
  @ApiZodBody(telegramLoginPollSchema)
  linkTelegramPoll(
    @CurrentTgUser() user: User,
    @Body(new ZodValidationPipe(telegramLoginPollSchema)) body: TelegramLoginPollInput,
  ) {
    return this.telegram.poll(body.loginId, body.secret, user.id);
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logoutAll(@CurrentTgUser() user: User) {
    await this.auth.tokens.revokeAll(user.id);
  }
}
