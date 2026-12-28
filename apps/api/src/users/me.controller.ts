import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import {
  ledgerQuerySchema,
  submitContactSchema,
  type LedgerQuery,
  type SubmitContactInput,
} from '@clubpass/shared';
import { CurrentTgUser, TelegramAuth } from '../auth/decorators';
import { InitDataError, validateContactResponse } from '../auth/telegram-init-data';
import { ApiZodBody, ApiZodQuery, ZodValidationPipe } from '../common/zod';
import type { Env } from '../config/env';
import { WalletService } from '../wallet/wallet.service';
import { UsersService } from './users.service';

/** Mini App mijozi uchun: profil va hamyon. */
@ApiTags('me')
@TelegramAuth()
@Controller('me')
export class MeController {
  constructor(
    private readonly wallets: WalletService,
    private readonly users: UsersService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Get()
  async profile(@CurrentTgUser() user: User) {
    const wallet = await this.wallets.getByUserId(user.id);
    return {
      id: user.id,
      telegramId: user.telegramId,
      firstName: user.firstName,
      phone: user.phone,
      balance: wallet.balance,
      /** Bonus (keshbek, promo, sovg'a) — avval shu sarflanadi */
      bonusBalance: wallet.bonusBalance,
      /** Glavniy klubdagi o'yin uchun ushlab turilgan, hali sarflanmagan pul */
      held: await this.wallets.heldFor(user.id),
      birthDate: user.birthDate ? user.birthDate.toISOString().slice(0, 10) : null,
    };
  }

  /** Telegram "raqamni ulashish" natijasi (imzo tekshiriladi). Balans to'ldirishdan oldin majburiy. */
  @Post('phone')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(submitContactSchema)
  async submitPhone(
    @CurrentTgUser() user: User,
    @Body(new ZodValidationPipe(submitContactSchema)) body: SubmitContactInput,
  ) {
    let contact;
    try {
      contact = validateContactResponse(
        body.response,
        this.config.get('TELEGRAM_BOT_TOKEN', { infer: true }),
        this.config.get('TELEGRAM_INITDATA_MAX_AGE_SEC', { infer: true }),
      );
    } catch (err) {
      if (err instanceof InitDataError) throw new BadRequestException('Kontakt tasdiqlanmadi');
      throw err;
    }
    if (BigInt(contact.telegramUserId) !== user.telegramId) {
      throw new ForbiddenException('Faqat o\u2018z raqamingizni ulashing');
    }
    const res = await this.users.setPhone(BigInt(contact.telegramUserId), contact.phone);
    if (res === 'taken') throw new ConflictException('Bu raqam boshqa akkauntga bog\u2018langan');
    return { phone: contact.phone };
  }

  @Get('wallet')
  async wallet(@CurrentTgUser() user: User) {
    const wallet = await this.wallets.getByUserId(user.id);
    return {
      balance: wallet.balance,
      bonusBalance: wallet.bonusBalance,
      updatedAt: wallet.updatedAt,
    };
  }

  @Get('wallet/ledger')
  @ApiZodQuery(ledgerQuerySchema)
  async ledger(
    @CurrentTgUser() user: User,
    @Query(new ZodValidationPipe(ledgerQuerySchema)) query: LedgerQuery,
  ) {
    const wallet = await this.wallets.getByUserId(user.id);
    const items = await this.wallets.listEntries(wallet.id, query.limit, query.cursor);
    const last = items[items.length - 1];
    return { items, nextCursor: items.length === query.limit && last ? last.id : null };
  }
}
