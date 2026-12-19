import { z } from 'zod';

// --- Mobil ilova: mijoz kirishi (Google, Telegram bot) ---

/** Telegram orqali kirish so'rovi shuncha yashaydi */
export const TELEGRAM_LOGIN_TTL_SEC = 300;
/** Ilova holatni so'rash oralig'i (tavsiya) */
export const TELEGRAM_LOGIN_POLL_MS = 2000;
/** Bot /start parametri prefiksi: `login_<loginId>` */
export const TELEGRAM_LOGIN_START_PREFIX = 'login_';

export const googleLoginSchema = z.object({
  idToken: z.string().min(20).max(4096),
});
export type GoogleLoginInput = z.infer<typeof googleLoginSchema>;

export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(20).max(200),
});
export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;

export const telegramLoginStartSchema = z.object({
  /** Botda ko'rsatiladi: "iPhone 15", "Samsung A54" */
  device: z.string().trim().min(1).max(60).optional(),
});
export type TelegramLoginStartInput = z.infer<typeof telegramLoginStartSchema>;

export const telegramLoginPollSchema = z.object({
  loginId: z.string().regex(/^[a-f0-9]{32}$/),
  secret: z.string().min(20).max(100),
});
export type TelegramLoginPollInput = z.infer<typeof telegramLoginPollSchema>;

export interface TelegramLoginStart {
  loginId: string;
  /** Faqat ilovada saqlanadi — holatni so'rash uchun */
  secret: string;
  /** Ilovada ko'rsatiladi; bot ham shu kodni ko'rsatadi — foydalanuvchi solishtiradi */
  code: string;
  /** Telegram'ni ochadigan havola */
  botUrl: string;
  expiresAt: string;
}

export interface CustomerProfile {
  id: string;
  firstName: string | null;
  phone: string | null;
  email: string | null;
  hasTelegram: boolean;
  hasGoogle: boolean;
}

export interface CustomerTokens {
  accessToken: string;
  refreshToken: string;
  /** accessToken amal qilish muddati, soniya */
  expiresIn: number;
  user: CustomerProfile;
}

export type TelegramLoginPoll =
  | { status: 'pending' }
  | { status: 'rejected' }
  | { status: 'expired' }
  /** Bog'lashda: bu Telegram boshqa hisobga ulangan */
  | { status: 'conflict' }
  | { status: 'linked'; user: CustomerProfile }
  | ({ status: 'approved' } & CustomerTokens);
