import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  installLicenseSchema,
  type InstallLicenseInput,
  type LocalServerStatus,
} from '@clubpass/shared';
import { AuditService } from '../audit/audit.service';
import type { AdminPrincipal } from '../auth/auth.types';
import { AdminAuth, CurrentAdmin } from '../auth/decorators';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { LocalService } from './local.service';

@ApiTags('local')
@Controller('local')
export class LocalController {
  constructor(
    private readonly local: LocalService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Ochiq: panel oflayn bo'limlarni yashiradi, server kodini ko'rsatadi. Bulutda `offline: false`. */
  @Get('status')
  status(): Promise<LocalServerStatus> {
    return this.local.status();
  }

  /**
   * Litsenziya kalitini kiritish. Klub bloklangan bo'lsa ham ishlashi kerak, shuning uchun
   * `:clubId` guard'i emas, egalik shu yerda tekshiriladi.
   */
  @Post('license')
  @HttpCode(HttpStatus.OK)
  @AdminAuth()
  @ApiZodBody(installLicenseSchema)
  async install(
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(installLicenseSchema)) body: InstallLicenseInput,
  ): Promise<LocalServerStatus> {
    const owner = await this.prisma.staff.count({ where: { userId: admin.userId, role: 'OWNER' } });
    if (owner === 0) throw new ForbiddenException('Faqat klub egasi');
    const status = await this.local.install(body.key);
    await this.audit.recordForUser(admin.userId, {
      actorId: admin.userId,
      action: 'local.installLicense',
      data: { expiresAt: status.license?.expiresAt },
    });
    return status;
  }
}
