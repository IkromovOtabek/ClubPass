import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { QrTokenPayload } from '@clubpass/shared';
import Redis from 'ioredis';
import { randomBytes } from 'node:crypto';
import type { Env } from '../config/env';
import { ClockService, REDIS } from '../infra/infra.module';

const TOKEN_RE = /^[A-Za-z0-9_-]{24}$/;
const tokenKey = (token: string) => 'qr:t:' + token;
const pcKey = (pcId: string) => 'qr:pc:' + pcId;

/** Bir martalik, qisqa muddatli, PC'ga bog'langan QR token (Redis TTL). */
@Injectable()
export class QrTokenService {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly config: ConfigService<Env, true>,
    private readonly clock: ClockService,
  ) {}

  /** Yangi token beradi va PC'ning oldingi tokenini bekor qiladi. */
  async issue(pcId: string): Promise<QrTokenPayload> {
    const ttl = this.config.get('QR_TOKEN_TTL_SEC', { infer: true });
    const token = randomBytes(18).toString('base64url');
    const prev = await this.redis.get(pcKey(pcId));
    const multi = this.redis.multi();
    if (prev) multi.del(tokenKey(prev));
    multi.set(tokenKey(token), pcId, 'EX', ttl).set(pcKey(pcId), token, 'EX', ttl);
    await multi.exec();

    const bot = this.config.get('TELEGRAM_BOT_USERNAME', { infer: true });
    const app = this.config.get('TELEGRAM_MINIAPP_NAME', { infer: true });
    return {
      token,
      url: 'https://t.me/' + bot + '/' + app + '?startapp=pc_' + token,
      expiresAt: new Date(this.clock.now().getTime() + ttl * 1000).toISOString(),
    };
  }

  /** Tokenni iste'mol qilmasdan PC'ni aniqlaydi (oldindan ko'rish uchun). */
  async peek(token: string): Promise<string | null> {
    if (!TOKEN_RE.test(token)) return null;
    return this.redis.get(tokenKey(token));
  }

  /** Atomar iste'mol: token faqat bir marta ishlaydi. */
  async consume(token: string): Promise<string | null> {
    if (!TOKEN_RE.test(token)) return null;
    const pcId = await this.redis.getdel(tokenKey(token));
    if (pcId) {
      // PC'ning joriy tokeni shu bo'lsa — bog'lanishni ham o'chiramiz
      const current = await this.redis.get(pcKey(pcId));
      if (current === token) await this.redis.del(pcKey(pcId));
    }
    return pcId;
  }

  async revokeForPc(pcId: string): Promise<void> {
    const prev = await this.redis.get(pcKey(pcId));
    if (prev) await this.redis.del(tokenKey(prev), pcKey(pcId));
  }
}
