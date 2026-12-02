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
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  approveAllEnrollmentsSchema,
  approveEnrollmentSchema,
  claimEnrollmentSchema,
  createEnrollTokenSchema,
  type ApproveAllEnrollmentsInput,
  type ApproveEnrollmentInput,
  type ClaimEnrollmentInput,
  type CreateEnrollTokenInput,
} from '@clubpass/shared';
import type { Request } from 'express';
import { AdminAuth, CurrentAdmin, MANAGERS } from '../auth/decorators';
import type { AdminPrincipal } from '../auth/auth.types';
import { ClubScopeService } from '../clubs/club-scope.service';
import { clientIp } from '../common/client-ip';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { EnrollmentService } from './enrollment.service';
import { LanService } from './lan.service';

/** Kompyuter qo'shish: o'rnatish tokenlari, ulanish so'rovlari, LAN skaneri. */
@ApiTags('enrollment')
@Controller('clubs/:clubId')
export class EnrollmentController {
  constructor(
    private readonly enrollment: EnrollmentService,
    private readonly lan: LanService,
    private readonly scope: ClubScopeService,
    private readonly prisma: PrismaService,
  ) {}

  // --- O'rnatish tokenlari ---
  /** Token faqat shu javobda bir marta ko'rsatiladi */
  @Post('enroll-tokens')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(createEnrollTokenSchema)
  createToken(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(createEnrollTokenSchema)) body: CreateEnrollTokenInput,
    @CurrentAdmin() admin: AdminPrincipal,
  ) {
    return this.enrollment.createToken(clubId, body.hours, admin.userId);
  }

  @Get('enroll-tokens')
  @AdminAuth(...MANAGERS)
  listTokens(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.enrollment.listTokens(clubId);
  }

  @Delete('enroll-tokens/:tokenId')
  @AdminAuth(...MANAGERS)
  @HttpCode(HttpStatus.NO_CONTENT)
  revokeToken(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('tokenId', ParseUUIDPipe) tokenId: string,
  ) {
    return this.enrollment.revokeToken(clubId, tokenId);
  }

  // --- Ulanish so'rovlari ---
  @Get('enrollments')
  @AdminAuth(...MANAGERS)
  list(@Param('clubId', ParseUUIDPipe) clubId: string, @Req() req: Request) {
    return this.enrollment.list(clubId, clientIp(req.socket.remoteAddress, req.headers));
  }

  /** Kompyuter ekranidagi kod bilan shu klubga bog'lash (keyin tasdiqlanadi) */
  @Post('enrollments/claim')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(claimEnrollmentSchema)
  claim(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(claimEnrollmentSchema)) body: ClaimEnrollmentInput,
  ) {
    return this.enrollment.claim(clubId, body.code);
  }

  @Post('enrollments/approve-all')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(approveAllEnrollmentsSchema)
  approveAll(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(approveAllEnrollmentsSchema)) body: ApproveAllEnrollmentsInput,
    @CurrentAdmin() admin: AdminPrincipal,
  ) {
    return this.enrollment.approveAll(clubId, body.zoneId, admin.userId);
  }

  @Post('enrollments/:enrollmentId/approve')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(approveEnrollmentSchema)
  approve(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body(new ZodValidationPipe(approveEnrollmentSchema)) body: ApproveEnrollmentInput,
    @CurrentAdmin() admin: AdminPrincipal,
  ) {
    return this.enrollment.approve(clubId, enrollmentId, body, admin.userId);
  }

  @Post('enrollments/:enrollmentId/reject')
  @AdminAuth(...MANAGERS)
  @HttpCode(HttpStatus.NO_CONTENT)
  reject(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @CurrentAdmin() admin: AdminPrincipal,
  ) {
    return this.enrollment.reject(clubId, enrollmentId, admin.userId);
  }

  // --- LAN skaneri ---
  @Post('lan/scan')
  @AdminAuth(...MANAGERS)
  scan(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.lan.startScan(clubId);
  }

  @Get('lan/devices')
  @AdminAuth(...MANAGERS)
  devices(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.lan.devices(clubId);
  }

  @Delete('lan/devices')
  @AdminAuth(...MANAGERS)
  @HttpCode(HttpStatus.NO_CONTENT)
  clearDevices(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.lan.clearDevices(clubId);
  }

  // --- Apparat o'zgarishi ---
  /** Admin apparat o'zgarishini ko'rib chiqdi — ogohlantirish olib tashlanadi */
  @Post('pcs/:pcId/hardware-ack')
  @AdminAuth(...MANAGERS)
  @HttpCode(HttpStatus.NO_CONTENT)
  async hardwareAck(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
  ) {
    await this.scope.pc(clubId, pcId);
    await this.prisma.pc.update({ where: { id: pcId }, data: { hardwareChangedAt: null } });
  }
}
