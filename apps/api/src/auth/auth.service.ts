import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ClubStatus, Prisma, StaffRole } from '@prisma/client';
import type { RegisterClubInput } from '@clubpass/shared';
import type { Env } from '../config/env';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import type { AdminJwtPayload } from './auth.types';
import { hashPassword, verifyPassword } from './password';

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
  ) {}

  async adminLogin(login: string, password: string): Promise<{ accessToken: string }> {
    const user = await this.prisma.user.findUnique({
      where: { login },
      select: {
        id: true,
        passwordHash: true,
        isSuperAdmin: true,
        _count: { select: { staff: true } },
      },
    });
    const ok = await verifyPassword(password, user?.passwordHash ?? (await this.dummyHash));
    // Kamida bitta klubda xodim yoki platforma super admini bo'lganlar admin panelga kiradi
    if (!user || !user.passwordHash || !ok || (user._count.staff === 0 && !user.isSuperAdmin)) {
      throw new UnauthorizedException("Login yoki parol noto'g'ri");
    }
    return { accessToken: await this.sign(user.id) };
  }

  /**
   * Klub egasining o'zi ro'yxatdan o'tishi: egasi (login/parol), klub (TRIAL, sinov muddati
   * bilan) va OWNER yozuvi bitta tranzaksiyada yaratiladi. Javobda darhol kirish tokeni.
   */
  async registerClub(input: RegisterClubInput): Promise<{ accessToken: string; clubId: string }> {
    if (!this.config.get('CLUB_REGISTRATION_ENABLED', { infer: true })) {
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
      return { accessToken: await this.sign(userId), clubId };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('Bu login band');
      }
      throw err;
    }
  }

  registrationInfo(): { enabled: boolean; trialDays: number } {
    return {
      enabled: this.config.get('CLUB_REGISTRATION_ENABLED', { infer: true }),
      trialDays: this.config.get('CLUB_TRIAL_DAYS', { infer: true }),
    };
  }

  private sign(userId: string): Promise<string> {
    const payload: AdminJwtPayload = { sub: userId, typ: 'admin' };
    return this.jwt.signAsync(payload);
  }
}
