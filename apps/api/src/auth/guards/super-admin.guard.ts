import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import '../auth.types';

/**
 * Platforma super admini. Belgi har so'rovda bazadan o'qiladi — huquq olib tashlansa
 * eski token ham darhol ishlamay qoladi. AdminJwtGuard'dan keyin qo'yiladi.
 */
@Injectable()
export class SuperAdminGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (!req.admin) throw new ForbiddenException("Ruxsat yo'q");
    const user = await this.prisma.user.findUnique({
      where: { id: req.admin.userId },
      select: { isSuperAdmin: true },
    });
    if (!user?.isSuperAdmin) throw new ForbiddenException("Ruxsat yo'q");
    return true;
  }
}
