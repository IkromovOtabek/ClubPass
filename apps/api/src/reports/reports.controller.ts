import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  adminSessionsQuerySchema,
  reportQuerySchema,
  type AdminSessionsQuery,
  type ReportQuery,
} from '@clubpass/shared';
import { ANY_STAFF, AdminAuth, MANAGERS } from '../auth/decorators';
import { ApiZodQuery, ZodValidationPipe } from '../common/zod';
import { ReportsService } from './reports.service';

@ApiTags('reports')
@Controller('clubs/:clubId')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  /** Sessiyalar ro'yxati (filtr: holat, to'lov turi, sana oralig'i — klub vaqti bo'yicha). */
  @Get('sessions')
  @AdminAuth(...ANY_STAFF)
  @ApiZodQuery(adminSessionsQuerySchema)
  sessions(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Query(new ZodValidationPipe(adminSessionsQuerySchema)) query: AdminSessionsQuery,
  ) {
    return this.reports.sessions(clubId, query);
  }

  /** Kunlik daromad, PC bandligi va top mijozlar. */
  @Get('reports/summary')
  @AdminAuth(...MANAGERS)
  @ApiZodQuery(reportQuerySchema)
  summary(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQuery,
  ) {
    return this.reports.summary(clubId, query.from, query.to);
  }
}
