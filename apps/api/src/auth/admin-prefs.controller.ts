import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { uiLayoutSchema, type UiLayout } from '@clubpass/shared';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { AdminAuth, CurrentAdmin } from './decorators';
import type { AdminPrincipal } from './auth.types';

/**
 * Xodimning shaxsiy sozlamalari (klub ma'lumoti emas): admin panel bloklari joylashuvi.
 * Faqat o'z yozuvi o'qiladi va yoziladi.
 */
@ApiTags('admin')
@Controller('admin/me')
export class AdminPrefsController {
  constructor(private readonly prisma: PrismaService) {}

  /** Joriy xodim: ism, login, super admin belgisi va xavfsizlik holati (2FA, PIN). */
  @Get()
  @AdminAuth()
  async me(@CurrentAdmin() admin: AdminPrincipal) {
    const { totpEnabledAt, pinHash, ...u } = await this.prisma.user.findUniqueOrThrow({
      where: { id: admin.userId },
      select: {
        id: true,
        login: true,
        firstName: true,
        isSuperAdmin: true,
        totpEnabledAt: true,
        pinHash: true,
      },
    });
    return { ...u, twoFactorEnabled: totpEnabledAt !== null, hasPin: pinHash !== null };
  }

  @Get('ui-layout')
  @AdminAuth()
  async getLayout(@CurrentAdmin() admin: AdminPrincipal): Promise<UiLayout> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: admin.userId },
      select: { uiLayout: true },
    });
    const parsed = uiLayoutSchema.safeParse(user.uiLayout ?? {});
    return parsed.success ? parsed.data : {};
  }

  @Put('ui-layout')
  @AdminAuth()
  @ApiZodBody(uiLayoutSchema)
  async setLayout(
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(uiLayoutSchema)) body: UiLayout,
  ): Promise<UiLayout> {
    await this.prisma.user.update({
      where: { id: admin.userId },
      data: {
        uiLayout: Object.keys(body).length ? (body as Prisma.InputJsonValue) : Prisma.DbNull,
      },
    });
    return body;
  }
}
