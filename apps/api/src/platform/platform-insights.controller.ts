import {
  BadRequestException,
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
import type { Request } from 'express';
import {
  platformAgentUpdateSchema,
  platformAuditQuerySchema,
  platformDashboardQuerySchema,
  platformFinanceQuerySchema,
  platformPaymentsQuerySchema,
  platformPcsQuerySchema,
  platformStaffSecuritySchema,
  type PlatformAgentUpdateInput,
  type PlatformAuditQuery,
  type PlatformDashboardQuery,
  type PlatformFinanceQuery,
  type PlatformPaymentsQuery,
  type PlatformPcsQuery,
  type PlatformStaffSecurityInput,
} from '@clubpass/shared';
import { AuditAction } from '../audit/audit.interceptor';
import type { AdminPrincipal } from '../auth/auth.types';
import { CurrentAdmin, SuperAdminAuth } from '../auth/decorators';
import { ApiZodBody, ApiZodQuery, ZodValidationPipe } from '../common/zod';
import { PlatformInsightsService } from './platform-insights.service';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Super admin ko'rinishlari (dashboard, klub kartasi, moliya, kompyuterlar, audit) va
 * xodim hisobi amallari. Amallar audit interceptor orqali klub jurnaliga yoziladi.
 */
@ApiTags('platform')
@Controller('platform')
@SuperAdminAuth()
export class PlatformInsightsController {
  constructor(private readonly insights: PlatformInsightsService) {}

  @Get('dashboard')
  @ApiZodQuery(platformDashboardQuerySchema)
  dashboard(@Query(new ZodValidationPipe(platformDashboardQuerySchema)) q: PlatformDashboardQuery) {
    return this.insights.dashboard(q.days);
  }

  @Get('clubs/:clubId/detail')
  detail(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.insights.clubDetail(clubId);
  }

  /** Parolni tiklash, 2FA'ni o'chirish, barcha qurilmalardan chiqarish, blokdan ochish */
  @Post('clubs/:clubId/staff/:userId/security')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(platformStaffSecuritySchema)
  @AuditAction((req: Request) => {
    const action = (req.body as { action?: unknown } | undefined)?.action;
    return 'platform.security.' + (typeof action === 'string' ? action : 'unknown');
  })
  staffSecurity(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body(new ZodValidationPipe(platformStaffSecuritySchema)) body: PlatformStaffSecurityInput,
  ) {
    return this.insights.staffSecurity(clubId, userId, body);
  }

  @Get('finance')
  @ApiZodQuery(platformFinanceQuerySchema)
  finance(@Query(new ZodValidationPipe(platformFinanceQuerySchema)) q: PlatformFinanceQuery) {
    const from = new Date(q.from);
    const to = new Date(q.to);
    const duration = to.getTime() - from.getTime();
    if (!Number.isFinite(duration) || duration <= 0 || duration > 366 * DAY_MS) {
      throw new BadRequestException('Hisob davri 1 yildan oshmasligi kerak');
    }
    return this.insights.finance(from, to);
  }

  @Get('payments')
  @ApiZodQuery(platformPaymentsQuerySchema)
  payments(@Query(new ZodValidationPipe(platformPaymentsQuerySchema)) q: PlatformPaymentsQuery) {
    return this.insights.payments(q);
  }

  @Get('pcs')
  @ApiZodQuery(platformPcsQuerySchema)
  pcs(@Query(new ZodValidationPipe(platformPcsQuerySchema)) q: PlatformPcsQuery) {
    return this.insights.pcs(q);
  }

  /** Bir tugma bilan barcha klublardagi eskirgan agentlarni yangilash */
  @Post('agent-update')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(platformAgentUpdateSchema)
  agentUpdate(
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(platformAgentUpdateSchema)) body: PlatformAgentUpdateInput,
  ) {
    return this.insights.agentUpdateAll(admin.userId, body.clubIds);
  }

  @Get('audit')
  @ApiZodQuery(platformAuditQuerySchema)
  audit(@Query(new ZodValidationPipe(platformAuditQuerySchema)) q: PlatformAuditQuery) {
    return this.insights.audit(q);
  }
}
