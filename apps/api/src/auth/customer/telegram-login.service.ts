import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import {
  TELEGRAM_LOGIN_START_PREFIX,
  TELEGRAM_LOGIN_TTL_SEC,
  type TelegramLoginPoll,
  type TelegramLoginStart,
} from '@clubpass/shared';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import Redis from 'ioredis';
import type { Env } from '../../config/env';
import { ClockService, REDIS } from '../../infra/infra.module';
import { PrismaService } from '../../prisma/prisma.service';
import { UsersService } from '../../users/users.service';
import type { TelegramWebAppUser } from '../telegram-init-data';
import { CustomerAuthService, customerProfile } from './customer-auth.service';

type Status = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CONFLICT' | 'LINKED';

interface PendingLogin {
  secretHash: string;
  code: string;
  device: string | null;
  /** login — kirish/ro'yxatdan o'tish; link — kirgan hisobga Telegram'ni ulash */
  intent: 'login' | 'link';
  linkUserId: string | null;
  status: Status;
  userId: string | null;
}

export interface TelegramLoginRequest {
  code: string;
  device: string | null;
  intent: 'login' | 'link';
}

const key = (loginId: string) => 'tglogin:' + loginId;
const sha = (v: string) => createHash('sha256').update(v).digest();
const LOGIN_ID_RE = /^[a-f0-9]{32}$/;

/**
 * Telegram bot orqali kirish: ilova so'rov ochadi va botni `?start=login_<id>` bilan ochadi,
 * bot foydalanuvchiga ilovadagi 4 raqamli kodni ko'rsatib tasdiqlatadi. Ilova `poll` bilan
 * natijani oladi (faqat so'rovni ochgan qurilma — `secret` unda). Natija bir marta beriladi.
 */
@Injectable()
export class TelegramLoginService {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly auth: CustomerAuthService,
    private readonly config: ConfigService<Env, true>,
    private readonly clock: ClockService,
  ) {}

  async start(device: string | undefined, linkUserId?: string): Promise<TelegramLoginStart> {
    const loginId = randomBytes(16).toString('hex');
    const secret = randomBytes(32).toString('base64url');
    const code = String(randomInt(0, 10_000)).padStart(4, '0');
    const data: PendingLogin = {
      secretHash: sha(secret).toString('hex'),
      code,
      device: device ?? null,
      intent: linkUserId ? 'link' : 'login',
      linkUserId: linkUserId ?? null,
      status: 'PENDING',
      userId: null,
    };
    await this.redis.set(key(loginId), JSON.stringify(data), 'EX', TELEGRAM_LOGIN_TTL_SEC);
    const bot = this.config.get('TELEGRAM_BOT_USERNAME', { infer: true });
    return {
      loginId,
      secret,
      code,
      botUrl: `https://t.me/${bot}?start=${TELEGRAM_LOGIN_START_PREFIX}${loginId}`,
      expiresAt: new Date(this.clock.now().getTime() + TELEGRAM_LOGIN_TTL_SEC * 1000).toISOString(),
    };
  }

  private async load(loginId: string): Promise<PendingLogin | null> {
    if (!LOGIN_ID_RE.test(loginId)) return null;
    const raw = await this.redis.get(key(loginId));
    return raw ? (JSON.parse(raw) as PendingLogin) : null;
  }

  private save(loginId: string, data: PendingLogin) {
    return this.redis.set(key(loginId), JSON.stringify(data), 'KEEPTTL', 'XX');
  }

  /** Bot uchun: kutilayotgan so'rov (kod va qurilma) yoki null */
  async describe(loginId: string): Promise<TelegramLoginRequest | null> {
    const data = await this.load(loginId);
    if (!data || data.status !== 'PENDING') return null;
    return { code: data.code, device: data.device, intent: data.intent };
  }

  /** Bot: foydalanuvchi «Tasdiqlash»ni bosdi */
  async approve(
    loginId: string,
    tg: TelegramWebAppUser,
  ): Promise<'approved' | 'linked' | 'conflict' | 'expired'> {
    const data = await this.load(loginId);
    if (!data || data.status !== 'PENDING') return 'expired';
    if (data.intent === 'login') {
      const user = await this.users.upsertFromTelegram(tg);
      await this.save(loginId, { ...data, status: 'APPROVED', userId: user.id });
      return 'approved';
    }
    const result = await this.link(data.linkUserId!, BigInt(tg.id), tg.first_name);
    await this.save(loginId, {
      ...data,
      status: result === 'linked' ? 'LINKED' : 'CONFLICT',
      userId: data.linkUserId,
    });
    return result;
  }

  private async link(userId: string, telegramId: bigint, firstName?: string) {
    const owner = await this.prisma.user.findUnique({
      where: { telegramId },
      select: { id: true },
    });
    if (owner) return owner.id === userId ? 'linked' : 'conflict';
    try {
      const res = await this.prisma.user.updateMany({
        where: { id: userId, telegramId: null },
        data: { telegramId },
      });
      if (res.count !== 1) return 'conflict';
      if (firstName) {
        await this.prisma.user.updateMany({
          where: { id: userId, firstName: null },
          data: { firstName },
        });
      }
      return 'linked';
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return 'conflict';
      }
      throw err;
    }
  }

  async reject(loginId: string): Promise<boolean> {
    const data = await this.load(loginId);
    if (!data || data.status !== 'PENDING') return false;
    await this.save(loginId, { ...data, status: 'REJECTED' });
    return true;
  }

  /** Ilova: holat. Yakuniy natija bir marta beriladi (keyin — expired). */
  async poll(loginId: string, secret: string, linkUserId?: string): Promise<TelegramLoginPoll> {
    const data = await this.load(loginId);
    if (!data) return { status: 'expired' };
    const expected = Buffer.from(data.secretHash, 'hex');
    const given = sha(secret);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
      return { status: 'expired' };
    }
    // Bog'lash so'rovini faqat uni ochgan hisob o'qiydi
    if (
      (data.intent === 'link') !== Boolean(linkUserId) ||
      data.linkUserId !== (linkUserId ?? null)
    ) {
      return { status: 'expired' };
    }
    if (data.status === 'PENDING') return { status: 'pending' };
    // Bir marta: parallel so'rovlardan faqat o'chirgani natijani oladi
    if ((await this.redis.del(key(loginId))) !== 1) return { status: 'expired' };
    if (data.status === 'REJECTED') return { status: 'rejected' };
    if (data.status === 'CONFLICT') return { status: 'conflict' };
    const user = await this.prisma.user.findUnique({ where: { id: data.userId! } });
    if (!user) return { status: 'expired' };
    if (data.status === 'LINKED') return { status: 'linked', user: customerProfile(user) };
    return { status: 'approved', ...(await this.auth.session(user)) };
  }
}
