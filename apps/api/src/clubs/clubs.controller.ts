import { Body, Controller, Get, Param, ParseUUIDPipe, Patch } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { updateClubSchema, type UpdateClubInput } from '@clubpass/shared';
import { ANY_STAFF, AdminAuth, CurrentAdmin } from '../auth/decorators';
import type { AdminPrincipal } from '../auth/auth.types';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';

const clubSelect = {
  id: true,
  name: true,
  address: true,
  timezone: true,
  commissionBps: true,
  createdAt: true,
} as const;

@ApiTags('clubs')
@Controller('clubs')
export class ClubsController {
  constructor(private readonly prisma: PrismaService) {}

  /** Xodim ishlaydigan klublar va undagi roli. */
  @Get()
  @AdminAuth()
  async mine(@CurrentAdmin() admin: AdminPrincipal) {
    const staff = await this.prisma.staff.findMany({
      where: { userId: admin.userId },
      select: { role: true, club: { select: clubSelect } },
      orderBy: { createdAt: 'asc' },
    });
    return staff.map((s) => ({ ...s.club, role: s.role }));
  }

  @Get(':clubId')
  @AdminAuth(...ANY_STAFF)
  get(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.prisma.club.findUniqueOrThrow({ where: { id: clubId }, select: clubSelect });
  }

  /** Komissiya (commissionBps) bu yerda o'zgarmaydi — u ClubPass bilan shartnoma bo'yicha. */
  @Patch(':clubId')
  @AdminAuth('OWNER')
  @ApiZodBody(updateClubSchema)
  update(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(updateClubSchema)) body: UpdateClubInput,
  ) {
    return this.prisma.club.update({ where: { id: clubId }, data: body, select: clubSelect });
  }
}
