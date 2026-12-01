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
import {
  closeShiftSchema,
  openShiftSchema,
  sessionHistoryQuerySchema,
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
