import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import { ledgerQuerySchema, type LedgerQuery } from '@clubpass/shared';
import { CurrentTgUser, TelegramAuth } from '../auth/decorators';
import { ApiZodQuery, ZodValidationPipe } from '../common/zod';
import { WalletService } from '../wallet/wallet.service';

/** Mini App mijozi uchun: profil va hamyon. */
@ApiTags('me')
@TelegramAuth()
@Controller('me')
export class MeController {
  constructor(private readonly wallets: WalletService) {}

  @Get()
  async profile(@CurrentTgUser() user: User) {
    const wallet = await this.wallets.getByUserId(user.id);
    return {
      id: user.id,
      telegramId: user.telegramId,
      firstName: user.firstName,
      phone: user.phone,
      balance: wallet.balance,
    };
  }

  @Get('wallet')
  async wallet(@CurrentTgUser() user: User) {
    const wallet = await this.wallets.getByUserId(user.id);
    return { balance: wallet.balance, updatedAt: wallet.updatedAt };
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
