import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { adminLoginSchema, type AdminLoginInput } from '@clubpass/shared';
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
  @ApiOkResponse({ description: '{ accessToken }' })
  @ApiTooManyRequestsResponse({ description: "Juda ko'p urinish" })
  login(@Body(new ZodValidationPipe(adminLoginSchema)) body: AdminLoginInput) {
    return this.auth.adminLogin(body.login, body.password);
  }
}
