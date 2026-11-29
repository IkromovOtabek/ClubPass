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
