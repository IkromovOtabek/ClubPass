import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { User } from '@prisma/client';
import {
  createPaymentSchema,
  sessionHistoryQuerySchema,
  type CreatePaymentInput,
  type SessionHistoryQuery,
} from '@clubpass/shared';
import { CurrentTgUser, TelegramAuth } from '../auth/decorators';
import { ApiZodBody, ApiZodQuery, ZodValidationPipe } from '../common/zod';
import { ClickService, type ClickRequest } from './click.service';
import { PaymeService } from './payme.service';
import { PaymentsService } from './payments.service';

/** Mini App: onlayn to'ldirish (Click/Payme sahifasiga yo'naltirish), holat va tarix. */
@ApiTags('me')
@Controller('me/payments')
@TelegramAuth()
export class MyPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  /** Ulangan provayderlar va summa chegaralari */
  @Get('options')
  options() {
    return { providers: this.payments.enabledProviders(), ...this.payments.limits() };
  }

  @Post()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000,
    getTracker: (request: { tgUser?: { id: string } }) => request.tgUser?.id ?? 'anonymous' } })
  @ApiZodBody(createPaymentSchema)
  create(
    @CurrentTgUser() user: User,
    @Body(new ZodValidationPipe(createPaymentSchema)) body: CreatePaymentInput,
  ) {
    return this.payments.create(user.id, body.provider, body.amount);
  }

  @Get()
  @ApiZodQuery(sessionHistoryQuerySchema)
  list(
    @CurrentTgUser() user: User,
    @Query(new ZodValidationPipe(sessionHistoryQuerySchema)) query: SessionHistoryQuery,
  ) {
    return this.payments.listForUser(user.id, query.limit);
  }

  @Get(':paymentId')
  get(@CurrentTgUser() user: User, @Param('paymentId', ParseUUIDPipe) paymentId: string) {
    return this.payments.getForUser(user.id, paymentId);
  }
}

/**
 * Provayder callback'lari (ochiq endpointlar, himoya — imzo/kalit tekshiruvi). Javob doim
 * HTTP 200: xato protokolning o'z kodi bilan qaytariladi.
 */
@Controller('payments')
export class PaymentCallbacksController {
  constructor(
    private readonly click: ClickService,
    private readonly payme: PaymeService,
  ) {}

  @Post('click/prepare')
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint()
  clickPrepare(@Body() body: ClickRequest) {
    return this.click.prepare(body ?? {});
  }

  @Post('click/complete')
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint()
  clickComplete(@Body() body: ClickRequest) {
    return this.click.complete(body ?? {});
  }

  @Post('payme')
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint()
  paymeRpc(@Headers('authorization') auth: string | undefined, @Body() body: unknown) {
    return this.payme.handle(auth, body);
  }
}
