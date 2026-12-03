import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import {
  createPromoSchema,
  redeemPromoSchema,
  setBirthDateSchema,
  updatePromoSchema,
  type CreatePromoInput,
  type RedeemPromoInput,
  type SetBirthDateInput,
  type UpdatePromoInput,
} from '@clubpass/shared';
import { AdminAuth, CurrentTgUser, MANAGERS, TelegramAuth } from '../auth/decorators';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { LoyaltyService } from './loyalty.service';

/** Mini App: promo-kod kiritish va tug'ilgan kun. */
@ApiTags('loyalty')
@Controller('me')
@TelegramAuth()
export class MeLoyaltyController {
  constructor(private readonly loyalty: LoyaltyService) {}

  @Post('promo')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(redeemPromoSchema)
  redeem(
    @CurrentTgUser() user: User,
    @Body(new ZodValidationPipe(redeemPromoSchema)) body: RedeemPromoInput,
  ) {
    return this.loyalty.redeemPromo(user.id, body.code);
  }

  @Put('birth-date')
  @ApiZodBody(setBirthDateSchema)
  setBirthDate(
    @CurrentTgUser() user: User,
    @Body(new ZodValidationPipe(setBirthDateSchema)) body: SetBirthDateInput,
  ) {
    return this.loyalty.setBirthDate(user.id, body.birthDate);
  }
}

/** Admin: klub promo-kodlari (egasi va administrator). */
@ApiTags('loyalty')
@Controller('clubs/:clubId/promo-codes')
export class PromoCodesController {
  constructor(private readonly loyalty: LoyaltyService) {}

  @Get()
  @AdminAuth(...MANAGERS)
  list(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.loyalty.listPromos(clubId);
  }

  @Post()
  @AdminAuth(...MANAGERS)
  @ApiZodBody(createPromoSchema)
  create(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(createPromoSchema)) body: CreatePromoInput,
  ) {
    return this.loyalty.createPromo(clubId, body);
  }

  @Patch(':promoId')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(updatePromoSchema)
  update(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('promoId', ParseUUIDPipe) promoId: string,
    @Body(new ZodValidationPipe(updatePromoSchema)) body: UpdatePromoInput,
  ) {
    return this.loyalty.updatePromo(clubId, promoId, body);
  }

  @Delete(':promoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @AdminAuth(...MANAGERS)
  remove(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('promoId', ParseUUIDPipe) promoId: string,
  ) {
    return this.loyalty.removePromo(clubId, promoId);
  }
}
