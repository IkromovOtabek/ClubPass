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
  /** Mobil ilova: Google OAuth Client ID'lari (iOS, Android, Web — vergul bilan); bo'sh — Google bilan kirish o'chiq */
  GOOGLE_CLIENT_IDS: z.string().optional(),
  /** Mobil ilova access tokeni (soniya) va refresh tokeni (kun) */
  CUSTOMER_ACCESS_TTL_SEC: z.coerce.number().int().min(60).max(86_400).default(3600),
  CUSTOMER_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(60),
  AUTH_THROTTLE_LIMIT: z.coerce.number().int().positive().default(5),
  /**
   * Internetsiz klub (lokal server, deploy/local): Telegram, rasm qidiruvi va onlayn xizmatlar o'chadi,
   * ro'yxatdan o'tish faqat birinchi klub uchun, klub holatini litsenziya kaliti belgilaydi.
   */
  OFFLINE_MODE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /** Server kodi va litsenziya saqlanadigan papka (Docker volume) */
  LOCAL_DATA_DIR: z.string().min(1).default('./data'),
  /** Agentlar ulanadigan lokal manzil: http://<server IP>:4000 */
  LOCAL_SERVER_URL: z.url().optional(),
  /** Bulut: oflayn klublarga litsenziya imzolaydigan yopiq kalit fayli (`pnpm --filter @clubpass/api license -- init`) */
  LICENSE_PRIVATE_KEY_FILE: z.string().min(1).optional(),
  /** Klub egasining o'zi ro'yxatdan o'tishi: yoqilganmi va sinov muddati (kun) */
  CLUB_REGISTRATION_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  CLUB_TRIAL_DAYS: z.coerce.number().int().min(1).max(365).default(7),
  /** QR havolasi: https://t.me/<bot>/<app>?startapp=pc_<token> */
  TELEGRAM_BOT_USERNAME: z.string().min(1).default('clubpass_dev_bot'),
  TELEGRAM_MINIAPP_NAME: z.string().min(1).default('app'),
  /** Bot: off — o'chiq (testlar), polling — long polling (dev/pilot). */
  TELEGRAM_BOT_MODE: z.enum(['off', 'polling']).default('off'),
  /** Mini App'ning HTTPS manzili (BotFather'dagi bilan bir xil) — /start tugmasi uchun */
  MINIAPP_URL: z.url().optional(),
  /** Mobil ilova do'konlari: qulf ekranidagi "yuklab olish" QR'i /app/download orqali shu yerga yo'naltiradi */
  /**
   * UzbekVoice TTS (https://uzbekvoice.ai) — admin ovozli xabarlari. Kalit yo'q bo'lsa o'chiq,
   * panel brauzer ovoziga qaytadi.
   */
  UZBEKVOICE_API_KEY: z.string().min(1).optional(),
  UZBEKVOICE_MODEL: z.enum(['lola', 'shoira', 'kamola', 'jasur', 'sevinch']).default('lola'),
  UZBEKVOICE_URL: z.url().default('https://uzbekvoice.ai/api/v1/tts'),
  /**
   * O'yin rasmlari: rasmi yo'q o'yinga avval Steam do'konidan (kalitsiz), topilmasa OpenAI
   * bilan yasaladi (kalit bo'lsa), oxiri — neon muqova. false — tarmoqqa chiqilmaydi (testlar).
   */
  GAME_ICON_ONLINE: z.enum(['true', 'false']).default('true'),
  /** Agent ulanganda o'yinlarni avtomatik skanerlab katalogga (nofaol) qo'shish */
  GAME_AUTO_IMPORT: z.enum(['true', 'false']).default('true'),
  /** Rasmlar agenti avtomatik: ishga tushgach 2 daqiqada, keyin har N soatda (0 — faqat panel tugmasi) */
  GAME_ICONS_AUTO_HOURS: z.coerce.number().min(0).max(168).default(24),
  OPENAI_API_KEY: z.string().min(1).optional(),
  /** SteamGridDB (https://www.steamgriddb.com/profile/preferences/api) — tik o'yin muqovalari; bo'lmasa faqat Steam */
  STEAMGRIDDB_API_KEY: z.string().min(1).optional(),
  OPENAI_IMAGE_MODEL: z.string().min(1).default('gpt-image-1'),
  APP_IOS_URL: z.url().optional(),
  APP_ANDROID_URL: z.url().optional(),
  /**
   * Windows agent arxivi (admin panel → Kompyuter qo'shish → "Agentni yuklab olish"). Biri yetarli:
   * URL — tashqi havola (CDN, GitHub Release), FILE — serverdagi zip yo'li (nisbiy bo'lsa API ishchi papkasidan).
   */
  AGENT_DOWNLOAD_URL: z.url().optional(),
  AGENT_DOWNLOAD_FILE: z.string().min(1).optional(),
  /**
   * Kameralar (MediaMTX media server). MEDIA_AUTH_SECRET bo'lmasa jonli ko'rish o'chiq.
   * Media server har ulanishda `POST /media/auth?secret=<MEDIA_AUTH_SECRET>` ni so'raydi.
   */
  MEDIA_AUTH_SECRET: z.string().min(16).optional(),
  /** Klubdagi agent oqimni shu manzilga uzatadi (internetdan ochiq RTSP porti) */
  MEDIA_PUBLISH_URL: z
    .string()
    .regex(/^rtsps?:\/\/[^\s/@]+(:\d+)?$/, 'rtsp://host:port ko‘rinishida')
    .default('rtsp://localhost:8554'),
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
  BILLING_TICK_SEC: z.coerce.number().int().min(1).max(10).default(5),

  // --- Onlayn to'ldirish (Click, Payme). Kalit berilmagan provayder o'chiq hisoblanadi. ---
  /** Bir martalik to'ldirish chegaralari, tiyinda */
  PAYMENT_MIN_TIYIN: z.coerce.bigint().positive().default(500_000n),
  PAYMENT_MAX_TIYIN: z.coerce.bigint().positive().default(200_000_000n),
  /** To'lovdan keyin qaytish manzili (Mini App havolasi). Bo'sh bo'lsa t.me/<bot>/<app> */
  PAYMENT_RETURN_URL: z.url().optional(),
  CLICK_SERVICE_ID: z.string().regex(/^\d+$/).optional(),
  CLICK_MERCHANT_ID: z.string().regex(/^\d+$/).optional(),
  CLICK_SECRET_KEY: z.string().min(1).optional(),
  PAYME_MERCHANT_ID: z.string().min(1).optional(),
  /** Kassa kaliti (test rejimida — test kaliti) */
  PAYME_KEY: z.string().min(1).optional(),
  /** true — checkout.test.paycom.uz (sandbox) */
  PAYME_TEST_MODE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** Fiskal chek: xizmat MXIK (IKPU) kodi va o'lchov birligi (package) kodi */
  PAYME_FISCAL_IKPU: z
    .string()
    .regex(/^\d{17}$/)
    .optional(),
  PAYME_FISCAL_PACKAGE_CODE: z.string().min(1).optional(),
  /** Yaratilgan, lekin bajarilmagan Payme tranzaksiyasi shuncha vaqtdan keyin bekor (Payme talabi: 12 soat) */
  PAYME_TX_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(12 * 3600 * 1000),
});

export type Env = z.infer<typeof envSchema>;

/** ConfigModule uchun: noto'g'ri .env bo'lsa ilova ishga tushmaydi. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Env xato: ${z.prettifyError(parsed.error)}`);
  }
  if (parsed.data.OFFLINE_MODE) {
    return { ...parsed.data, TELEGRAM_BOT_MODE: 'off', GAME_ICON_ONLINE: 'false' };
  }
  return parsed.data;
}
