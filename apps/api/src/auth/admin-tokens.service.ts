import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import type { AdminJwtPayload } from './auth.types';

@Injectable()
export class AdminTokensService {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  issue(userId: string, version: number): Promise<string> {
    return this.jwt.signAsync({ sub: userId, typ: 'admin', ver: version });
  }

  async verify(token: string): Promise<AdminJwtPayload> {
    const error = () => new UnauthorizedException('Token yaroqsiz');
    let payload: AdminJwtPayload;
    try {
      payload = await this.jwt.verifyAsync<AdminJwtPayload>(token);
    } catch {
      throw error();
    }
    if (payload.typ !== 'admin' || !payload.sub || !Number.isInteger(payload.ver) || !payload.exp) {
      throw error();
    }
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { adminAuthVersion: true, isSuperAdmin: true, _count: { select: { staff: true } } },
    });
    if (!user || user.adminAuthVersion !== payload.ver || (!user.isSuperAdmin && !user._count.staff)) {
      throw error();
    }
    return payload;
  }
}
