import {
  applyDecorators,
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiSecurity,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { StaffRole, User } from '@prisma/client';
import type { Request } from 'express';
import './auth.types';
import type { AdminPrincipal } from './auth.types';
import { AdminJwtGuard } from './guards/admin-jwt.guard';
import { CLUB_ROLES_KEY, ClubRolesGuard } from './guards/club-roles.guard';
import { SuperAdminGuard } from './guards/super-admin.guard';
import { TelegramAuthGuard } from './guards/telegram-auth.guard';

/** Klubdagi barcha xodimlar (o'qish uchun). */
export const ANY_STAFF: StaffRole[] = ['OWNER', 'ADMIN', 'CASHIER'];
/** Sozlamalarni o'zgartira oladiganlar. */
export const MANAGERS: StaffRole[] = ['OWNER', 'ADMIN'];

/**
 * Admin JWT + (agar rollar berilsa) `:clubId` bo'yicha xodim roli tekshiruvi.
 * Rollar berilsa, route'da `:clubId` parametri bo'lishi shart.
 */
export function AdminAuth(...roles: StaffRole[]) {
  return applyDecorators(
    SetMetadata(CLUB_ROLES_KEY, roles),
    UseGuards(AdminJwtGuard, ClubRolesGuard),
    ApiBearerAuth('admin'),
    ApiUnauthorizedResponse({ description: "Token yo'q yoki yaroqsiz" }),
    ApiForbiddenResponse({ description: "Bu klub uchun ruxsat yo'q" }),
  );
}

/** Platforma super admini (barcha klublar). */
export function SuperAdminAuth() {
  return applyDecorators(
    UseGuards(AdminJwtGuard, SuperAdminGuard),
    ApiBearerAuth('admin'),
    ApiUnauthorizedResponse({ description: "Token yo'q yoki yaroqsiz" }),
    ApiForbiddenResponse({ description: 'Faqat super admin' }),
  );
}

/** Mijoz: Telegram Mini App (Authorization: tma <initData>) yoki mobil ilova (Bearer <customer JWT>). */
export function TelegramAuth() {
  return applyDecorators(
    UseGuards(TelegramAuthGuard),
    ApiSecurity('telegram'),
    ApiUnauthorizedResponse({ description: 'initData yaroqsiz' }),
  );
}

export const CurrentAdmin = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AdminPrincipal =>
    ctx.switchToHttp().getRequest<Request>().admin!,
);

export const CurrentTgUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): User => ctx.switchToHttp().getRequest<Request>().tgUser!,
);
