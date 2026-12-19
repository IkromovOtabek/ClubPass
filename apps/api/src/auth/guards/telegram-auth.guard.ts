import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { Env } from '../../config/env';
import { UsersService } from '../../users/users.service';
import '../auth.types';
import { CustomerTokensService } from '../customer/customer-tokens.service';
import { InitDataError, validateInitData } from '../telegram-init-data';

/**
 * Mijoz: Telegram Mini App (`tma <initData>` — har so'rovda HMAC, foydalanuvchi kerak bo'lsa yaratiladi)
 * yoki mobil ilova (`Bearer <customer JWT>`). Admin tokeni bu yerda qabul qilinmaydi.
 */
@Injectable()
export class TelegramAuthGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly users: UsersService,
    private readonly customerTokens: CustomerTokensService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const header = req.headers.authorization ?? '';
    if (header.startsWith('Bearer ')) {
      req.tgUser = await this.customerTokens.verifyAccess(header.slice(7));
      return true;
    }
    if (!header.startsWith('tma '))
      throw new UnauthorizedException('initData yoki token talab qilinadi');
    let data;
    try {
      data = validateInitData(
        header.slice(4),
        this.config.get('TELEGRAM_BOT_TOKEN', { infer: true }),
        this.config.get('TELEGRAM_INITDATA_MAX_AGE_SEC', { infer: true }),
      );
    } catch (err) {
      if (err instanceof InitDataError) throw new UnauthorizedException('initData yaroqsiz');
      throw err;
    }
    req.tgUser = await this.users.upsertFromTelegram(data.user);
    return true;
  }
}
