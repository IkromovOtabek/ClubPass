import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';
import {
  adminLoginSchema,
  adminTwoFactorSchema,
  registerClubSchema,
  type AdminLoginInput,
  type AdminTwoFactorInput,
  type RegisterClubInput,
} from '@clubpass/shared';
import { clientIp } from '../common/client-ip';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { AuthService } from './auth.service';

/** Bir IP'dan daqiqasiga login urinishlari (AUTH_THROTTLE_LIMIT, standart 5). */
function authThrottleLimit(): number {
  const n = Number(process.env.AUTH_THROTTLE_LIMIT);
  return Number.isInteger(n) && n > 0 ? n : 5;
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('admin/login')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: () => authThrottleLimit(), ttl: 60_000 } })
  @ApiZodBody(adminLoginSchema)
  @ApiOkResponse({ description: '{ accessToken } yoki { twoFactorRequired, challenge }' })
  @ApiTooManyRequestsResponse({ description: "Juda ko'p urinish yoki hisob vaqtincha bloklangan" })
  login(
    @Req() req: Request,
    @Body(new ZodValidationPipe(adminLoginSchema)) body: AdminLoginInput,
  ) {
    return this.auth.adminLogin(
      body.login,
      body.password,
      clientIp(req.socket.remoteAddress, req.headers),
    );
  }

  /** 2FA: login javobidagi `challenge` + authenticator kodi → token. */
  @Post('admin/2fa')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: () => authThrottleLimit(), ttl: 60_000 } })
  @ApiZodBody(adminTwoFactorSchema)
  @ApiOkResponse({ description: '{ accessToken }' })
  twoFactor(
    @Req() req: Request,
    @Body(new ZodValidationPipe(adminTwoFactorSchema)) body: AdminTwoFactorInput,
  ) {
    return this.auth.twoFactor(
      body.challenge,
      body.code,
      clientIp(req.socket.remoteAddress, req.headers),
    );
  }

  /** Ro'yxatdan o'tish sahifasi uchun: yoqilganmi va sinov muddati (ochiq). */
  @Get('registration')
  registration() {
    return this.auth.registrationInfo();
  }

  /** Klub egasi o'zi ro'yxatdan o'tadi (ochiq, IP bo'yicha cheklangan). */
  @Post('register-club')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: () => authThrottleLimit(), ttl: 60_000 } })
  @ApiZodBody(registerClubSchema)
  @ApiOkResponse({ description: '{ accessToken, clubId }' })
  @ApiTooManyRequestsResponse({ description: "Juda ko'p urinish" })
  register(@Body(new ZodValidationPipe(registerClubSchema)) body: RegisterClubInput) {
    return this.auth.registerClub(body);
  }
}
