import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import {
  cashTopupSchema,
  customerAdjustSchema,
  customerImportSchema,
  customerSearchQuerySchema,
  type CashTopupInput,
  type CustomerAdjustInput,
  type CustomerImportInput,
  type CustomerSearchQuery,
} from '@clubpass/shared';
import {
  ANY_STAFF,
  AdminAuth,
  CurrentAdmin,
  CurrentTgUser,
  MANAGERS,
  TelegramAuth,
} from '../auth/decorators';
import type { AdminPrincipal } from '../auth/auth.types';
import { ApiZodBody, ApiZodQuery, ZodValidationPipe } from '../common/zod';
import type { Env } from '../config/env';
import { CloudRelayService } from '../glavniy/cloud-relay.service';
import { CustomersService } from './customers.service';

/** Kassir: mijozni telefon/Telegram ID/ism bo'yicha topish va naqd balans to'ldirish. */
@ApiTags('customers')
@Controller('clubs/:clubId/customers')
export class CustomersController {
  constructor(
    private readonly customers: CustomersService,
    private readonly config: ConfigService<Env, true>,
    private readonly relay: CloudRelayService,
  ) {}

  @Get()
  @AdminAuth(...ANY_STAFF)
  @ApiZodQuery(customerSearchQuerySchema)
  search(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Query(new ZodValidationPipe(customerSearchQuerySchema)) query: CustomerSearchQuery,
  ) {
    // Glavniyda mijozlar bazasi yo'q — hamyon bulutda
    if (this.relay.enabled) return this.relay.searchCustomers(query.q);
    return this.customers.search(clubId, query.q);
  }

  /**
   * Mijoz rozilik QR'i: skanerlansa Mini App shu klubga ruxsat berish oynasini ochadi
   * (`startapp=club_<clubId>`). Ruxsatni faqat mijozning o'zi beradi.
   */
  @Get('consent-link')
  @AdminAuth(...ANY_STAFF)
  consentLink(@Param('clubId', ParseUUIDPipe) clubId: string) {
    if (this.relay.enabled) return { url: this.relay.consentUrl(clubId) };
    const bot = this.config.get('TELEGRAM_BOT_USERNAME', { infer: true });
    const app = this.config.get('TELEGRAM_MINIAPP_NAME', { infer: true });
    return { url: `https://t.me/${bot}/${app}?startapp=club_${clubId}` };
  }

  /** Naqd to'ldirish joriy ochiq kassa smenasiga yoziladi (smena yopilganda kutilgan naqdga kiradi). */
  @Post(':userId/topup')
  @AdminAuth(...ANY_STAFF)
  @ApiZodBody(cashTopupSchema)
  topup(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(cashTopupSchema)) body: CashTopupInput,
  ) {
    if (this.relay.enabled) {
      return this.relay.topup(clubId, userId, admin.userId, body.amount, body.requestId);
    }
    return this.customers.cashTopup(clubId, userId, admin.userId, body.amount, body.requestId);
  }

  /** Hamyonni qo'lda tuzatish (sabab majburiy, audit'da shubhali). */
  @Post(':userId/adjust')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(customerAdjustSchema)
  adjust(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body(new ZodValidationPipe(customerAdjustSchema)) body: CustomerAdjustInput,
  ) {
    return this.customers.adjust(clubId, userId, body.amount, body.requestId);
  }

  /** Boshqa dasturdan (PanCafe, ClubTimer) mijozlar va balanslarni import qilish — faqat egasi. */
  @Post('import')
  @AdminAuth('OWNER')
  @ApiZodBody(customerImportSchema)
  import(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(customerImportSchema)) body: CustomerImportInput,
  ) {
    return this.customers.importCustomers(clubId, body.rows, body.requestId);
  }
}

@ApiTags('customers')
@TelegramAuth()
@Controller('me/wallet/clubs')
export class CustomerWalletClubsController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  list(@CurrentTgUser() user: User) {
    return this.customers.walletClubs(user.id);
  }

  @Put(':clubId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async allow(@CurrentTgUser() user: User, @Param('clubId', ParseUUIDPipe) clubId: string) {
    await this.customers.allowClub(user.id, clubId);
  }

  @Delete(':clubId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(@CurrentTgUser() user: User, @Param('clubId', ParseUUIDPipe) clubId: string) {
    await this.customers.revokeClub(user.id, clubId);
  }
}
