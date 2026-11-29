import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import type { AdminJwtPayload } from './auth.types';
import { hashPassword, verifyPassword } from './password';

@Injectable()
export class AuthService {
  /** Login topilmaganda ham vaqt bir xil bo'lishi uchun (foydalanuvchi borligini oshkor qilmaslik). */
  private readonly dummyHash = hashPassword('dummy-password-for-timing');

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async adminLogin(login: string, password: string): Promise<{ accessToken: string }> {
    const user = await this.prisma.user.findUnique({
      where: { login },
      select: { id: true, passwordHash: true, _count: { select: { staff: true } } },
    });
    const ok = await verifyPassword(password, user?.passwordHash ?? (await this.dummyHash));
    // Faqat kamida bitta klubda xodim bo'lganlar admin panelga kiradi
    if (!user || !user.passwordHash || !ok || user._count.staff === 0) {
      throw new UnauthorizedException("Login yoki parol noto'g'ri");
    }
    const payload: AdminJwtPayload = { sub: user.id, typ: 'admin' };
    return { accessToken: await this.jwt.signAsync(payload) };
  }
}
