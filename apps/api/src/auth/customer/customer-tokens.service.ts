import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { User } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import Redis from 'ioredis';
import type { Env } from '../../config/env';
import { REDIS } from '../../infra/infra.module';
import { PrismaService } from '../../prisma/prisma.service';

interface CustomerJwtPayload {
  sub: string;
  typ: 'customer';
  ver: number;
}

const refreshKey = (token: string) => 'cust:rt:' + createHash('sha256').update(token).digest('hex');

/**
 * Mobil ilova tokenlari: qisqa access JWT (`typ: customer`) va Redis'dagi aylanuvchi refresh token
 * (har ishlatilganda yangisi beriladi, eskisi o'chadi). `User.customerAuthVersion` oshirilsa —
 * barcha qurilmalardan chiqariladi.
 */
@Injectable()
export class CustomerTokensService {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  private get accessTtlSec(): number {
    return this.config.get('CUSTOMER_ACCESS_TTL_SEC', { infer: true });
  }

  async issue(user: Pick<User, 'id' | 'customerAuthVersion'>) {
    const payload: CustomerJwtPayload = {
      sub: user.id,
      typ: 'customer',
      ver: user.customerAuthVersion,
    };
    const accessToken = await this.jwt.signAsync(payload, { expiresIn: this.accessTtlSec });
    const refreshToken = randomBytes(32).toString('base64url');
    const days = this.config.get('CUSTOMER_REFRESH_TTL_DAYS', { infer: true });
    await this.redis.set(
      refreshKey(refreshToken),
      user.id + ':' + user.customerAuthVersion,
      'EX',
      days * 86_400,
    );
    return { accessToken, refreshToken, expiresIn: this.accessTtlSec };
  }

  /** Access token → foydalanuvchi (versiya mos bo'lishi shart). Admin tokeni qabul qilinmaydi. */
  async verifyAccess(token: string): Promise<User> {
    const invalid = () => new UnauthorizedException('Token yaroqsiz');
    let payload: CustomerJwtPayload;
    try {
      payload = await this.jwt.verifyAsync<CustomerJwtPayload>(token);
    } catch {
      throw invalid();
    }
    if (payload.typ !== 'customer' || !payload.sub || !Number.isInteger(payload.ver))
      throw invalid();
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || user.customerAuthVersion !== payload.ver) throw invalid();
    return user;
  }

  /** Refresh tokenni almashtirish (bir martalik: parallel so'rovdan faqat bittasi o'tadi) */
  async rotate(refreshToken: string) {
    const value = await this.redis.getdel(refreshKey(refreshToken));
    const invalid = () => new UnauthorizedException('Sessiya tugagan, qaytadan kiring');
    if (!value) throw invalid();
    const [userId, ver] = value.split(':');
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || String(user.customerAuthVersion) !== ver) throw invalid();
    return { user, tokens: await this.issue(user) };
  }

  async revoke(refreshToken: string): Promise<void> {
    await this.redis.del(refreshKey(refreshToken));
  }

  /** Barcha qurilmalardan chiqish */
  async revokeAll(userId: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { customerAuthVersion: { increment: 1 } },
    });
  }
}
