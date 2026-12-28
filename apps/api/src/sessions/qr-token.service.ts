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
const claimKey = (token: string) => 'qr:c:' + token;

export type ClaimResult = { pcId: string; status: 'new' | 'own' | 'other' } | null;

/**
 * Skanerlangan tokenni foydalanuvchiga band qiladi: ekrandagi token o'chadi (agent yangisini oladi),
 * band qilingan nusxa QR_CLAIM_TTL_SEC yashaydi — mijoz sahifani bemalol o'qib "Boshlash"ni bosadi.
 * KEYS: qr:t:<token>, qr:c:<token>; ARGV: userId, claimTtl, token
 */
const CLAIM_LUA = `
local pcId = redis.call('GET', KEYS[1])
if pcId then
  redis.call('DEL', KEYS[1])
  if redis.call('GET', 'qr:pc:' .. pcId) == ARGV[3] then redis.call('DEL', 'qr:pc:' .. pcId) end
  redis.call('SET', KEYS[2], pcId .. '|' .. ARGV[1], 'EX', tonumber(ARGV[2]))
  return {pcId, 'new'}
end
local claimed = redis.call('GET', KEYS[2])
if not claimed then return nil end
local sep = string.find(claimed, '|', 1, true)
local owner = string.sub(claimed, sep + 1)
return {string.sub(claimed, 1, sep - 1), owner == ARGV[1] and 'own' or 'other'}
`;

/** Band qilingan tokenni egasi atomar iste'mol qiladi. KEYS: qr:c:<token>; ARGV: userId */
const CONSUME_CLAIM_LUA = `
local claimed = redis.call('GET', KEYS[1])
if not claimed then return nil end
local sep = string.find(claimed, '|', 1, true)
if string.sub(claimed, sep + 1) ~= ARGV[1] then return nil end
redis.call('DEL', KEYS[1])
return string.sub(claimed, 1, sep - 1)
`;

/** Bir martalik, qisqa muddatli, PC'ga bog'langan QR token (Redis TTL). */
@Injectable()
export class QrTokenService {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly config: ConfigService<Env, true>,
    private readonly clock: ClockService,
  ) {}

  /** Glavniyda QR'ni bulut beradi (null — hozir internet yo'q) */
  remote?: (pcId: string) => Promise<QrTokenPayload | null>;

  /** Internetsiz klubda Mini App yo'q — QR chiqarilmaydi (qulf ekrani kod so'raydi). */
  get enabled(): boolean {
    return !this.config.get('OFFLINE_MODE', { infer: true }) || !!this.remote;
  }

  /** Yangi token beradi va PC'ning oldingi tokenini bekor qiladi. */
  async issue(pcId: string): Promise<QrTokenPayload | null> {
    if (this.remote) return this.remote(pcId);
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

  /** Skanerlangan tokenni foydalanuvchiga band qiladi (qarang: CLAIM_LUA). */
  async claim(token: string, userId: string): Promise<ClaimResult> {
    if (!TOKEN_RE.test(token)) return null;
    const ttl = this.config.get('QR_CLAIM_TTL_SEC', { infer: true });
    const res = (await this.redis.eval(
      CLAIM_LUA,
      2,
      tokenKey(token),
      claimKey(token),
      userId,
      ttl,
      token,
    )) as [string, 'new' | 'own' | 'other'] | null;
    return res ? { pcId: res[0], status: res[1] } : null;
  }

  /** Band qilingan tokenni iste'mol qiladi: faqat egasi va faqat bir marta. */
  async consumeClaim(token: string, userId: string): Promise<string | null> {
    if (!TOKEN_RE.test(token)) return null;
    return (await this.redis.eval(CONSUME_CLAIM_LUA, 1, claimKey(token), userId)) as string | null;
  }

  async revokeForPc(pcId: string): Promise<void> {
    const prev = await this.redis.get(pcKey(pcId));
    if (prev) await this.redis.del(tokenKey(prev), pcKey(pcId));
  }
}
