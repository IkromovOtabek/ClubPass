import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { LOGIN_LOCK_MIN, LOGIN_MAX_FAILURES } from '@clubpass/shared';
import { REDIS } from '../infra/infra.module';

export class AccountLockedException extends HttpException {
  constructor(retryAfterSec: number) {
    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        code: 'ACCOUNT_LOCKED',
        retryAfterSec,
        message: `Juda ko'p xato urinish. ${Math.ceil(retryAfterSec / 60)} daqiqadan keyin qayta urinib ko'ring`,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/**
 * Hisob bo'yicha xato urinishlar hisoblagichi (IP throttle'dan tashqari): ketma-ket
 * `LOGIN_MAX_FAILURES` xatodan keyin `LOGIN_LOCK_MIN` daqiqa blok. Muvaffaqiyatda tozalanadi.
 * `scope`: `login:<login>` (parol + 2FA), `pin:<userId>` (panel qulfi).
 */
@Injectable()
export class LoginLockService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  private key(scope: string) {
    return 'authfail:' + scope;
  }

  /** Bloklangan bo'lsa — 429. */
  async assertNotLocked(scope: string): Promise<void> {
    const k = this.key(scope);
    const n = Number(await this.redis.get(k)) || 0;
    if (n >= LOGIN_MAX_FAILURES) {
      const ttl = await this.redis.ttl(k);
      throw new AccountLockedException(ttl > 0 ? ttl : LOGIN_LOCK_MIN * 60);
    }
  }

  /** Xato urinish. Chegara yetganda true (shu urinish bilan bloklandi). */
  async fail(scope: string): Promise<boolean> {
    const k = this.key(scope);
    const n = await this.redis.incr(k);
    // Muddat har xatoda yangilanadi: oxirgi xatodan keyin LOGIN_LOCK_MIN daqiqa
    await this.redis.expire(k, LOGIN_LOCK_MIN * 60);
    return n === LOGIN_MAX_FAILURES;
  }

  /** Hozir bloklanganmi (super admin paneli uchun). */
  async isLocked(scope: string): Promise<boolean> {
    return (Number(await this.redis.get(this.key(scope))) || 0) >= LOGIN_MAX_FAILURES;
  }

  async reset(scope: string): Promise<void> {
    await this.redis.del(this.key(scope));
  }
}
