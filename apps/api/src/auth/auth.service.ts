import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ClubStatus, Prisma, StaffRole } from '@prisma/client';
import type { AdminLoginResult, RegisterClubInput } from '@clubpass/shared';
import { AuditService } from '../audit/audit.service';
import type { Env } from '../config/env';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { AdminTokensService } from './admin-tokens.service';
import { LoginLockService } from './login-lock.service';
import { hashPassword, verifyPassword } from './password';
import { decryptSecret, verifyTotp } from './totp';

/** 2FA bosqichi tokeni (parol to'g'ri, kod kutilmoqda) */
interface TwoFactorJwtPayload {
  sub: string;
  typ: 'admin-2fa';
  ver: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class AuthService {
  /** Login topilmaganda ham vaqt bir xil bo'lishi uchun (foydalanuvchi borligini oshkor qilmaslik). */
  private readonly dummyHash = hashPassword('dummy-password-for-timing');

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly clock: ClockService,
    private readonly lock: LoginLockService,
    private readonly audit: AuditService,
    private readonly tokens: AdminTokensService,
  ) {}

  /**
   * Parol bilan kirish. Hisob bo'yicha 5 xatodan keyin 15 daqiqa blok. 2FA yoqilgan bo'lsa
   * token o'rniga qisqa muddatli `challenge` qaytadi — kirish `twoFactor()` bilan tugaydi.
   */
  async adminLogin(login: string, password: string, ip: string | null): Promise<AdminLoginResult> {
    const scope = 'login:' + login.toLowerCase();
    await this.lock.assertNotLocked(scope);
    const user = await this.prisma.user.findUnique({
      where: { login },
      select: {
        id: true,
        passwordHash: true,
        adminAuthVersion: true,
        isSuperAdmin: true,
        totpEnabledAt: true,
        _count: { select: { staff: true } },
      },
    });
    const ok = await verifyPassword(password, user?.passwordHash ?? (await this.dummyHash));
    // Kamida bitta klubda xodim yoki platforma super admini bo'lganlar admin panelga kiradi
    if (!user || !user.passwordHash || !ok || (user._count.staff === 0 && !user.isSuperAdmin)) {
      const locked = await this.lock.fail(scope);
      if (user) {
        await this.audit.recordForUser(user.id, {
          actorId: user.id,
          action: locked ? 'auth.locked' : 'auth.loginFailed',
          ip,
          suspicious: locked,
        });
      }
      throw new UnauthorizedException("Login yoki parol noto'g'ri");
    }
    if (user.totpEnabledAt) {
      const payload: TwoFactorJwtPayload = { sub: user.id, typ: 'admin-2fa', ver: user.adminAuthVersion };
      return {
        twoFactorRequired: true,
        challenge: await this.jwt.signAsync(payload, { expiresIn: '5m' }),
      };
    }
    await this.lock.reset(scope);
    await this.audit.recordForUser(user.id, { actorId: user.id, action: 'auth.login', ip });
    return { accessToken: await this.tokens.issue(user.id, user.adminAuthVersion) };
  }

  /** 2FA kodi: xatolar parol xatolari bilan bitta hisoblagichda. */
  async twoFactor(
    challenge: string,
    code: string,
    ip: string | null,
  ): Promise<{ accessToken: string }> {
    let payload: TwoFactorJwtPayload;
    try {
      payload = await this.jwt.verifyAsync<TwoFactorJwtPayload>(challenge);
    } catch {
      throw new UnauthorizedException("Kirish muddati o'tdi, qaytadan kiring");
    }
    if (payload.typ !== 'admin-2fa' || !payload.sub) {
      throw new UnauthorizedException("Kirish muddati o'tdi, qaytadan kiring");
    }
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true, login: true, totpSecret: true, totpEnabledAt: true, totpLastStep: true,
        adminAuthVersion: true,
      },
    });
    if (!user?.login || !user.totpSecret || !user.totpEnabledAt || user.adminAuthVersion !== payload.ver) {
      throw new UnauthorizedException("Kirish muddati o'tdi, qaytadan kiring");
    }
    const scope = 'login:' + user.login.toLowerCase();
    await this.lock.assertNotLocked(scope);
    const step = verifyTotp(
      decryptSecret(user.totpSecret, this.config.get('JWT_SECRET', { infer: true })),
      code,
      this.clock.now(),
      user.totpLastStep,
    );
    if (step === null) {
      const locked = await this.lock.fail(scope);
      await this.audit.recordForUser(user.id, {
        actorId: user.id,
        action: locked ? 'auth.locked' : 'auth.twoFactorFailed',
        ip,
        suspicious: locked,
      });
      throw new UnauthorizedException("Kod noto'g'ri");
    }
    // Shu qadam ishlatildi — kodni qayta ishlatib bo'lmaydi (shartli yangilash — poyga yo'q)
    const used = await this.prisma.user.updateMany({
      where: {
        id: user.id,
        adminAuthVersion: payload.ver,
        OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }],
      },
      data: { totpLastStep: step },
    });
    if (used.count === 0) throw new UnauthorizedException("Kod noto'g'ri");
    await this.lock.reset(scope);
    await this.audit.recordForUser(user.id, { actorId: user.id, action: 'auth.login', ip });
    return { accessToken: await this.tokens.issue(user.id, user.adminAuthVersion) };
  }

  /**
   * Klub egasining o'zi ro'yxatdan o'tishi: egasi (login/parol), klub (TRIAL, sinov muddati
   * bilan) va OWNER yozuvi bitta tranzaksiyada yaratiladi. Javobda darhol kirish tokeni.
   */
  async registerClub(input: RegisterClubInput): Promise<{ accessToken: string; clubId: string }> {
    if (!(await this.registrationOpen())) {
      throw new ForbiddenException("Ro'yxatdan o'tish vaqtincha yopiq");
    }
    const days = this.config.get('CLUB_TRIAL_DAYS', { infer: true });
    const passwordHash = await hashPassword(input.password);
    try {
      const { userId, clubId } = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { login: input.login, passwordHash, firstName: input.firstName },
        });
        const club = await tx.club.create({
          data: {
            name: input.clubName,
            address: input.address || null,
            ownerId: user.id,
            status: ClubStatus.TRIAL,
            trialEndsAt: new Date(this.clock.now().getTime() + days * DAY_MS),
            contactPhone: input.phone,
          },
        });
        await tx.staff.create({
          data: { clubId: club.id, userId: user.id, role: StaffRole.OWNER },
        });
        return { userId: user.id, clubId: club.id };
      });
      return { accessToken: await this.tokens.issue(userId, 0), clubId };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('Bu login band');
      }
      throw err;
    }
  }

  /** Lokal serverda faqat birinchi klub o'zi ochiladi — aks holda sinov muddati qayta-qayta olinardi. */
  private async registrationOpen(): Promise<boolean> {
    if (!this.config.get('CLUB_REGISTRATION_ENABLED', { infer: true })) return false;
    if (!this.config.get('OFFLINE_MODE', { infer: true })) return true;
    return (await this.prisma.club.count()) === 0;
  }

  async registrationInfo(): Promise<{ enabled: boolean; trialDays: number }> {
    return {
      enabled: await this.registrationOpen(),
      trialDays: this.config.get('CLUB_TRIAL_DAYS', { infer: true }),
    };
  }

}
