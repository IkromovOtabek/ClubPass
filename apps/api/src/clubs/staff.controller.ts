import {
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Prisma, StaffRole } from '@prisma/client';
import {
  createStaffSchema,
  updateStaffSchema,
  type CreateStaffInput,
  type UpdateStaffInput,
} from '@clubpass/shared';
import { AdminAuth, CurrentAdmin, MANAGERS } from '../auth/decorators';
import type { AdminPrincipal } from '../auth/auth.types';
import { hashPassword } from '../auth/password';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';

/** Parol hash'i hech qachon javobga chiqmaydi. */
const staffSelect = {
  id: true,
  role: true,
  createdAt: true,
  user: { select: { id: true, login: true, firstName: true } },
} as const;

/**
 * Klub xodimlari: ro'yxat (egasi va administrator), qo'shish / rol / parol / o'chirish — faqat egasi.
 * Egasining yozuvi o'zgartirilmaydi va o'chirilmaydi. O'chirilgan xodim keyingi so'rovdayoq
 * kira olmaydi (ClubRolesGuard har so'rovda Staff'ni tekshiradi).
 */
@ApiTags('staff')
@Controller('clubs/:clubId/staff')
export class StaffController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  @Get()
  @AdminAuth(...MANAGERS)
  list(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.prisma.staff.findMany({
      where: { clubId },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
      select: staffSelect,
    });
  }

  @Post()
  @AdminAuth('OWNER')
  @ApiZodBody(createStaffSchema)
  async create(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(createStaffSchema)) body: CreateStaffInput,
  ) {
    const passwordHash = await hashPassword(body.password);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { login: body.login, passwordHash, firstName: body.firstName },
        });
        return tx.staff.create({
          data: { clubId, userId: user.id, role: body.role },
          select: staffSelect,
        });
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('Bu login band');
      }
      throw err;
    }
  }

  @Patch(':staffId')
  @AdminAuth('OWNER')
  @ApiZodBody(updateStaffSchema)
  async update(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('staffId', ParseUUIDPipe) staffId: string,
    @Body(new ZodValidationPipe(updateStaffSchema)) body: UpdateStaffInput,
  ) {
    const staff = await this.target(clubId, staffId);
    const updated = await this.prisma.$transaction(async (tx) => {
      if (body.firstName !== undefined || body.password !== undefined) {
        await tx.user.update({
          where: { id: staff.userId },
          data: {
            ...(body.firstName !== undefined && { firstName: body.firstName }),
            ...(body.password !== undefined && {
              passwordHash: await hashPassword(body.password),
              adminAuthVersion: { increment: 1 },
              totpPendingSecret: null,
            }),
          },
        });
      }
      return tx.staff.update({
        where: { id: staffId },
        data: { ...(body.role && { role: body.role }) },
        select: staffSelect,
      });
    });
    if (body.password !== undefined || body.role !== undefined) {
      this.realtime.disconnectAdminUser(staff.userId);
    }
    return updated;
  }

  @Delete(':staffId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @AdminAuth('OWNER')
  async remove(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('staffId', ParseUUIDPipe) staffId: string,
    @CurrentAdmin() admin: AdminPrincipal,
  ) {
    const staff = await this.target(clubId, staffId);
    if (staff.userId === admin.userId) throw new ForbiddenException("O'zingizni o'chira olmaysiz");
    await this.prisma.staff.delete({ where: { id: staffId } });
    this.realtime.disconnectAdminUser(staff.userId);
  }

  /** Shu klubdagi, egasi bo'lmagan xodim */
  private async target(clubId: string, staffId: string) {
    const staff = await this.prisma.staff.findFirst({ where: { id: staffId, clubId } });
    if (!staff) throw new NotFoundException('Xodim topilmadi');
    if (staff.role === StaffRole.OWNER) {
      throw new ForbiddenException("Klub egasini o'zgartirib bo'lmaydi");
    }
    return staff;
  }
}
