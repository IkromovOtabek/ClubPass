import {
  Body,
  ConflictException,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import {
  panelUnlockSchema,
  setPinSchema,
  setPasswordSchema,
  totpDisableSchema,
  totpEnableSchema,
  totpSetupSchema,
  type PanelUnlockInput,
  type SetPinInput,
  type SetPasswordInput,
  type TotpDisableInput,
  type TotpEnableInput,
  type TotpSetupResult,
  type TotpSetupInput,
} from '@clubpass/shared';
import { AuditService } from '../audit/audit.service';
import { clientIp } from '../common/client-ip';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import type { Env } from '../config/env';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import type { AdminPrincipal } from './auth.types';
import { AdminTokensService } from './admin-tokens.service';
import { AdminAuth, CurrentAdmin, MANAGERS } from './decorators';
import { LoginLockService } from './login-lock.service';
import { hashPassword, verifyPassword } from './password';
import { decryptSecret, encryptSecret, generateTotpSecret, otpauthUrl, verifyTotp } from './totp';

const ipOf = (req: Request) => clientIp(req.socket.remoteAddress, req.headers);

/**
 * Xodimning o'z xavfsizlik sozlamalari: TOTP 2FA, panel qulfi PIN'i va qulfni ochish.
 * Parol/kod xatolari login bilan bir hisoblagichda (5 xato — 15 daqiqa blok).
 */
@ApiTags('admin')
@Controller('admin/me')
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 30, ttl: 60_000 } })
export class AdminSecurityController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly clock: ClockService,
    private readonly lock: LoginLockService,
    private readonly audit: AuditService,
    private readonly tokens: AdminTokensService,
    private readonly realtime: RealtimeService,
  ) {}

  private get appSecret() {
    return this.config.get('JWT_SECRET', { infer: true });
  }

  private async user(userId: string) {
    return this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        login: true,
        passwordHash: true,
        pinHash: true,
        totpSecret: true,
        totpPendingSecret: true,
        totpEnabledAt: true,
        totpLastStep: true,
      },
    });
  }

  /** Parolni tekshiradi (login hisoblagichi bilan). */
  private async checkPassword(
    u: { id: string; login: string | null; passwordHash: string | null },
    password: string,
    ip: string | null,
  ) {
    const scope = 'login:' + (u.login ?? u.id).toLowerCase();
    await this.lock.assertNotLocked(scope);
    if (!u.passwordHash || !(await verifyPassword(password, u.passwordHash))) {
      const locked = await this.lock.fail(scope);
      if (locked) {
        await this.audit.recordForUser(u.id, {
          actorId: u.id,
          action: 'auth.locked',
          ip,
          suspicious: true,
        });
      }
      throw new UnauthorizedException("Parol noto'g'ri");
    }
  }

  @Post('2fa/setup')
  @HttpCode(HttpStatus.OK)
  @AdminAuth()
  @ApiZodBody(totpSetupSchema)
  async setup(
    @Req() req: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(totpSetupSchema)) body: TotpSetupInput,
  ): Promise<TotpSetupResult> {
    const u = await this.user(admin.userId);
    if (u.totpEnabledAt) throw new ConflictException('2FA allaqachon yoqilgan');
    await this.checkPassword(u, body.password, ipOf(req));
    const secret = generateTotpSecret();
    const updated = await this.prisma.user.updateMany({
      where: { id: u.id, adminAuthVersion: admin.version, totpEnabledAt: null },
      data: { totpPendingSecret: encryptSecret(secret, this.appSecret) },
    });
    if (!updated.count) throw new ConflictException("Xavfsizlik sozlamalari o'zgargan");
    return { secret, otpauthUrl: otpauthUrl(secret, u.login ?? u.id) };
  }

  @Post('2fa/enable')
  @HttpCode(HttpStatus.OK)
  @AdminAuth()
  @ApiZodBody(totpEnableSchema)
  async enable(
    @Req() req: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(totpEnableSchema)) body: TotpEnableInput,
  ) {
    const u = await this.user(admin.userId);
    if (u.totpEnabledAt) throw new ConflictException('2FA allaqachon yoqilgan');
    if (!u.totpPendingSecret) throw new ConflictException('Avval QR kodni oling');
    const secret = decryptSecret(u.totpPendingSecret, this.appSecret);
    const step = verifyTotp(secret, body.code, this.clock.now(), null);
    if (step === null) throw new UnauthorizedException("Kod noto'g'ri");
    const accessToken = await this.rotate(
      admin, { totpEnabledAt: null, totpPendingSecret: u.totpPendingSecret },
      {
        totpSecret: u.totpPendingSecret,
        totpPendingSecret: null,
        totpEnabledAt: this.clock.now(),
        totpLastStep: step,
      },
    );
    await this.audit.recordForUser(u.id, {
      actorId: u.id,
      action: 'auth.twoFactorEnabled',
      ip: ipOf(req),
    });
    return { twoFactorEnabled: true, accessToken };
  }

  @Post('2fa/disable')
  @HttpCode(HttpStatus.OK)
  @AdminAuth()
  @ApiZodBody(totpDisableSchema)
  async disable(
    @Req() req: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(totpDisableSchema)) body: TotpDisableInput,
  ) {
    const u = await this.user(admin.userId);
    if (!u.totpEnabledAt || !u.totpSecret) throw new ConflictException('2FA yoqilmagan');
    const required = await this.prisma.staff.count({
      where: { userId: u.id, role: { in: MANAGERS }, club: { require2fa: true } },
    });
    if (required > 0) {
      throw new ConflictException("Klubingizda 2FA majburiy — uni o'chirib bo'lmaydi");
    }
    await this.checkPassword(u, body.password, ipOf(req));
    const step = verifyTotp(
      decryptSecret(u.totpSecret, this.appSecret),
      body.code,
      this.clock.now(),
      u.totpLastStep,
    );
    if (step === null) throw new UnauthorizedException("Kod noto'g'ri");
    const accessToken = await this.rotate(
      admin, { totpSecret: u.totpSecret, totpLastStep: u.totpLastStep },
      { totpSecret: null, totpPendingSecret: null, totpEnabledAt: null, totpLastStep: null },
    );
    await this.audit.recordForUser(u.id, {
      actorId: u.id,
      action: 'auth.twoFactorDisabled',
      ip: ipOf(req),
      suspicious: true,
    });
    return { twoFactorEnabled: false, accessToken };
  }

  @Put('pin')
  @AdminAuth()
  @ApiZodBody(setPinSchema)
  async setPin(
    @Req() req: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(setPinSchema)) body: SetPinInput,
  ) {
    const u = await this.user(admin.userId);
    await this.checkPassword(u, body.password, ipOf(req));
    await this.prisma.user.update({
      where: { id: u.id },
      data: { pinHash: body.pin ? await hashPassword(body.pin) : null },
    });
    await this.lock.reset('pin:' + u.id);
    await this.audit.recordForUser(u.id, {
      actorId: u.id,
      action: body.pin ? 'auth.pinSet' : 'auth.pinRemoved',
      ip: ipOf(req),
    });
    return { hasPin: body.pin !== null };
  }

  /** Login parolini o'zgartirish: joriy parol tasdiqlanadi, keyin yangisi o'rnatiladi. */
  @Put('password')
  @AdminAuth()
  @ApiZodBody(setPasswordSchema)
  async setPassword(
    @Req() req: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(setPasswordSchema)) body: SetPasswordInput,
  ) {
    const u = await this.user(admin.userId);
    await this.checkPassword(u, body.password, ipOf(req));
    const accessToken = await this.rotate(admin, { passwordHash: u.passwordHash }, {
      passwordHash: await hashPassword(body.newPassword),
      totpPendingSecret: null,
    });
    await this.lock.reset('login:' + (u.login ?? u.id).toLowerCase());
    await this.audit.recordForUser(u.id, {
      actorId: u.id,
      action: 'auth.passwordChanged',
      ip: ipOf(req),
    });
    return { ok: true, accessToken };
  }

  private async rotate(
    admin: AdminPrincipal,
    where: Prisma.UserWhereInput,
    data: Prisma.UserUpdateManyMutationInput,
  ): Promise<string> {
    const updated = await this.prisma.user.updateMany({
      where: { ...where, id: admin.userId, adminAuthVersion: admin.version },
      data: { ...data, adminAuthVersion: { increment: 1 } },
    });
    if (updated.count !== 1) throw new ConflictException("Xavfsizlik sozlamalari o'zgargan");
    this.realtime.disconnectAdminUser(admin.userId);
    return this.tokens.issue(admin.userId, admin.version + 1);
  }

  /**
   * Harakatsizlikdan keyin qulflangan panelni ochish: PIN (o'rnatilgan bo'lsa) yoki parol.
   * 5 xato — 15 daqiqa blok (panel chiqib ketadi va qayta login so'raydi).
   */
  @Post('unlock')
  @HttpCode(HttpStatus.OK)
  @AdminAuth()
  @ApiZodBody(panelUnlockSchema)
  async unlock(
    @Req() req: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(panelUnlockSchema)) body: PanelUnlockInput,
  ) {
    const u = await this.user(admin.userId);
    if (body.password !== undefined) {
      await this.checkPassword(u, body.password, ipOf(req));
      return { ok: true };
    }
    const scope = 'pin:' + u.id;
    await this.lock.assertNotLocked(scope);
    if (!u.pinHash || !(await verifyPassword(body.pin!, u.pinHash))) {
      if (await this.lock.fail(scope)) {
        await this.audit.recordForUser(u.id, {
          actorId: u.id,
          action: 'auth.pinLocked',
          ip: ipOf(req),
          suspicious: true,
        });
      }
      throw new UnauthorizedException("PIN noto'g'ri");
    }
    await this.lock.reset(scope);
    return { ok: true };
  }
}
