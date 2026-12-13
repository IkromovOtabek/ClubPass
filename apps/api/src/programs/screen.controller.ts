import { Body, Controller, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { screenWatchSchema, type ScreenWatchInput } from '@clubpass/shared';
import { z } from 'zod';
import { AuditSkip } from '../audit/audit.interceptor';
import type { AdminPrincipal } from '../auth/auth.types';
import { AdminAuth, CurrentAdmin, MANAGERS } from '../auth/decorators';
import { ClubScopeService } from '../clubs/club-scope.service';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { ScreenViewService } from './screen-view.service';

const keepaliveSchema = z.object({ control: z.boolean().default(false) });

/**
 * Kompyuter ekranini jonli ko'rish va boshqarish (egasi/administrator). Boshlash audit'ga
 * sabab bilan tushadi (`screen.watch`, shubhali); keepalive va to'xtatish yozilmaydi.
 */
@ApiTags('screen')
@Controller('clubs/:clubId/pcs/:pcId/screen')
export class ScreenController {
  constructor(
    private readonly screen: ScreenViewService,
    private readonly scope: ClubScopeService,
  ) {}

  @Post('watch')
  @HttpCode(HttpStatus.OK)
  @AdminAuth(...MANAGERS)
  @ApiZodBody(screenWatchSchema)
  async watch(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(screenWatchSchema)) body: ScreenWatchInput,
  ) {
    const pc = await this.scope.pc(clubId, pcId);
    return this.screen.watch(pc, admin.userId, body.control ?? false);
  }

  @Post('keepalive')
  @HttpCode(HttpStatus.OK)
  @AuditSkip()
  @AdminAuth(...MANAGERS)
  async keepalive(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(keepaliveSchema)) body: z.infer<typeof keepaliveSchema>,
  ) {
    await this.scope.pc(clubId, pcId);
    return this.screen.keepalive(pcId, admin.userId, body.control);
  }

  @Post('stop')
  @HttpCode(HttpStatus.OK)
  @AuditSkip()
  @AdminAuth(...MANAGERS)
  async stop(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
    @CurrentAdmin() admin: AdminPrincipal,
  ) {
    await this.scope.pc(clubId, pcId);
    return this.screen.stop(pcId, admin.userId);
  }
}
