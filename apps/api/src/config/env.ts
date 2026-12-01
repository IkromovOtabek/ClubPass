import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  JWT_SECRET: z.string().min(32),
  JWT_EXPIRES_IN: z.string().default('12h'),
  TELEGRAM_BOT_TOKEN: z.string().min(1),
  TELEGRAM_INITDATA_MAX_AGE_SEC: z.coerce.number().int().positive().default(86400),
  AUTH_THROTTLE_LIMIT: z.coerce.number().int().positive().default(5),
  /** QR havolasi: https://t.me/<bot>/<app>?startapp=pc_<token> */
  TELEGRAM_BOT_USERNAME: z.string().min(1).default('clubpass_dev_bot'),
  TELEGRAM_MINIAPP_NAME: z.string().min(1).default('app'),
  /** Bot: off — o'chiq (testlar), polling — long polling (dev/pilot). */
  TELEGRAM_BOT_MODE: z.enum(['off', 'polling']).default('off'),
  /** Mini App'ning HTTPS manzili (BotFather'dagi bilan bir xil) — /start tugmasi uchun */
  MINIAPP_URL: z.url().optional(),
  QR_TOKEN_TTL_SEC: z.coerce.number().int().positive().default(30),
  /** Skanerlangan (band qilingan) token mijoz uchun shuncha yashaydi */
  QR_CLAIM_TTL_SEC: z.coerce.number().int().positive().default(120),
  /** Agentni ro'yxatdan o'tkazish kodi amal qilish muddati */
  AGENT_PAIRING_TTL_SEC: z.coerce.number().int().positive().default(600),
  /** Billing worker (BullMQ). Testlarda o'chiriladi va processDue() qo'lda chaqiriladi. */
  BILLING_WORKER_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  BILLING_TICK_SEC: z.coerce.number().int().min(1).max(60).default(5),
});

export type Env = z.infer<typeof envSchema>;

/** ConfigModule uchun: noto'g'ri .env bo'lsa ilova ishga tushmaydi. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Env xato: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
