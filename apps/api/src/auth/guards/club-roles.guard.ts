import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { StaffRole } from '@prisma/client';
import type { Request } from 'express';
import { clubAccessState, isClubUsable } from '@clubpass/shared';
import { ClockService } from '../../infra/infra.module';
import { PrismaService } from '../../prisma/prisma.service';
import { GLAVNIY_ALLOWED_KEY } from '../../glavniy/glavniy-allowed.decorator';
import '../auth.types';

export const CLUB_ROLES_KEY = 'clubRoles';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const clubStaffAccessSelect = {
  role: true,
  club: { select: { status: true, trialEndsAt: true, require2fa: true, glavniyLinkedAt: true } },
  user: { select: { totpEnabledAt: true } },
} as const;

export function clubStaffAccessError(
  staff: { role: StaffRole; club: Parameters<typeof clubAccessState>[0] & { require2fa: boolean }; user: { totpEnabledAt: Date | null } },
  now: Date,
) {
  if (staff.club.require2fa && staff.role !== 'CASHIER' && !staff.user.totpEnabledAt) {
    return {
      statusCode: 403,
      code: 'TWO_FACTOR_REQUIRED',
      message: '2FA yoqilishi shart',
    };
  }
  const state = clubAccessState(staff.club, now);
  if (!isClubUsable(state)) {
    return {
      statusCode: 403,
      code: 'CLUB_BLOCKED',
      accessState: state,
      message: state === 'SUSPENDED' ? "Klub to'xtatilgan" : 'Sinov muddati tugagan',
    };
  }
  return null;
}

/**
 * clubId bo'yicha cheklov: xodim faqat o'z klubida, ruxsat etilgan rol bilan ishlaydi.
 * Klub to'xtatilgan yoki sinov muddati tugagan bo'lsa — 403 (`code: CLUB_BLOCKED`).
 */
@Injectable()
export class ClubRolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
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
      select: clubStaffAccessSelect,
    });
    if (!staff || !roles.includes(staff.role)) {
      throw new ForbiddenException("Bu klub uchun ruxsat yo'q");
    }
    const error = clubStaffAccessError(staff, this.clock.now());
    if (error) throw new ForbiddenException(error);
    // Klubni glavniy boshqaradi: bu yerdagi o'zgarish glavniyga yetib bormasdi yoki uning yozuvi bilan to'qnashardi
    if (
      staff.club.glavniyLinkedAt &&
      !['GET', 'HEAD'].includes(req.method) &&
      !this.reflector.getAllAndOverride<boolean>(GLAVNIY_ALLOWED_KEY, [
        ctx.getHandler(),
        ctx.getClass(),
      ])
    ) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'GLAVNIY_MANAGED',
        message: "Klub glavniy kompyuterdan boshqariladi — bu yerda faqat ko'rish mumkin",
      });
    }
    return true;
  }
}
