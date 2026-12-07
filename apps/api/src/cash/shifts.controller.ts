import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CashMovementType } from '@prisma/client';
import {
  cashMovementSchema,
  closeShiftSchema,
  openShiftSchema,
  sessionHistoryQuerySchema,
  type CashMovementInput,
  type CloseShiftInput,
  type OpenShiftInput,
  type SessionHistoryQuery,
} from '@clubpass/shared';
import { ANY_STAFF, AdminAuth, CurrentAdmin, MANAGERS } from '../auth/decorators';
import type { AdminPrincipal } from '../auth/auth.types';
import { ApiZodBody, ApiZodQuery, ZodValidationPipe } from '../common/zod';
import { ShiftsService, shiftDto } from './shifts.service';

/** Kassa smenasi: ochish, joriy holat, yopish (kutilgan va sanalgan naqd), tarix. */
@ApiTags('shifts')
@Controller('clubs/:clubId/shifts')
export class ShiftsController {
  constructor(private readonly shifts: ShiftsService) {}

  @Post()
  @AdminAuth(...ANY_STAFF)
  @ApiZodBody(openShiftSchema)
  async open(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(openShiftSchema)) body: OpenShiftInput,
  ) {
    const shift = await this.shifts.open(clubId, admin.userId, body.openingCash);
    return shiftDto(await this.shifts.summary(shift));
  }

  /** Joriy ochiq smena va jonli hisob (yo'q bo'lsa null). */
  @Get('current')
  @AdminAuth(...ANY_STAFF)
  async current(@Param('clubId', ParseUUIDPipe) clubId: string) {
    const shift = await this.shifts.current(clubId);
    return shift ? shiftDto(await this.shifts.summary(shift)) : null;
  }

  /** Kassadan pul olish (inkassatsiya, xarajat) — faqat egasi/administrator. */
  @Post('current/withdraw')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(cashMovementSchema)
  withdraw(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(cashMovementSchema)) body: CashMovementInput,
  ) {
    return this.shifts.move(
      clubId,
      admin.userId,
      CashMovementType.WITHDRAW,
      body.amount,
      body.reason,
    );
  }

  /** Kassaga pul qo'shish (mayda pul, razmen). */
  @Post('current/deposit')
  @AdminAuth(...ANY_STAFF)
  @ApiZodBody(cashMovementSchema)
  deposit(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(cashMovementSchema)) body: CashMovementInput,
  ) {
    return this.shifts.move(
      clubId,
      admin.userId,
      CashMovementType.DEPOSIT,
      body.amount,
      body.reason,
    );
  }

  /** Z-hisobot (chop etish uchun). Kassir smenani yopayotganda ham ko'radi. */
  @Get(':shiftId/report')
  @AdminAuth(...ANY_STAFF)
  async report(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('shiftId', ParseUUIDPipe) shiftId: string,
  ) {
    return this.shifts.report(await this.shifts.get(clubId, shiftId));
  }

  @Post(':shiftId/close')
  @HttpCode(HttpStatus.OK)
  @AdminAuth(...ANY_STAFF)
  @ApiZodBody(closeShiftSchema)
  async close(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('shiftId', ParseUUIDPipe) shiftId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(closeShiftSchema)) body: CloseShiftInput,
  ) {
    return shiftDto(
      await this.shifts.close(clubId, shiftId, admin.userId, body.countedCash, body.note),
    );
  }

  @Get()
  @AdminAuth(...MANAGERS)
  @ApiZodQuery(sessionHistoryQuerySchema)
  async list(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Query(new ZodValidationPipe(sessionHistoryQuerySchema)) query: SessionHistoryQuery,
  ) {
    const shifts = await this.shifts.list(clubId, query.limit);
    return Promise.all(shifts.map(async (s) => shiftDto(await this.shifts.summary(s))));
  }

  @Get(':shiftId')
  @AdminAuth(...MANAGERS)
  async get(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('shiftId', ParseUUIDPipe) shiftId: string,
  ) {
    return shiftDto(await this.shifts.summary(await this.shifts.get(clubId, shiftId)));
  }
}
