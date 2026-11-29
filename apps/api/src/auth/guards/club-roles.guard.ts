import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { StaffRole } from '@prisma/client';
import type { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import '../auth.types';

export const CLUB_ROLES_KEY = 'clubRoles';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** clubId bo'yicha cheklov: xodim faqat o'z klubida, ruxsat etilgan rol bilan ishlaydi. */
@Injectable()
export class ClubRolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const roles = this.reflector.getAllAndOverride<StaffRole[] | undefined>(CLUB_ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!roles || roles.length === 0) return true;

    const req = ctx.switchToHttp().getRequest<Request>();
    const clubId = req.params['clubId'];
    // Noto'g'ri yoki begona clubId — bir xil javob (klub mavjudligini oshkor qilmaslik uchun)
    if (!req.admin || typeof clubId !== 'string' || !UUID_RE.test(clubId)) {
      throw new ForbiddenException("Bu klub uchun ruxsat yo'q");
    }
    const staff = await this.prisma.staff.findUnique({
      where: { clubId_userId: { clubId, userId: req.admin.userId } },
      select: { role: true },
    });
    if (!staff || !roles.includes(staff.role)) {
      throw new ForbiddenException("Bu klub uchun ruxsat yo'q");
    }
    return true;
  }
}
