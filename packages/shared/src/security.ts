import { z } from 'zod';

// --- Xodim xavfsizligi: 2FA, PIN, panel qulfi ---

/** Shu ketma-ket xato urinishdan keyin hisob vaqtincha bloklanadi */
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_LOCK_MIN = 15;
/** Shuncha daqiqa harakatsizlikdan keyin admin panel qulflanadi */
export const PANEL_IDLE_LOCK_MIN = 10;

const totpCode = z.string().regex(/^\d{6}$/, '6 xonali kod');

/** Parol to'g'ri, lekin 2FA yoqilgan — login javobi */
export interface TwoFactorChallenge {
  twoFactorRequired: true;
  /** Qisqa muddatli (5 daqiqa) bir martalik token, faqat `auth/admin/2fa` uchun */
  challenge: string;
}
export type AdminLoginResult = { accessToken: string } | TwoFactorChallenge;

export const adminTwoFactorSchema = z.object({
  challenge: z.string().min(20).max(1000),
  code: totpCode,
});
export type AdminTwoFactorInput = z.infer<typeof adminTwoFactorSchema>;

export const totpEnableSchema = z.object({ code: totpCode });
export type TotpEnableInput = z.infer<typeof totpEnableSchema>;

export const totpSetupSchema = z.object({ password: z.string().min(1).max(128) });
export type TotpSetupInput = z.infer<typeof totpSetupSchema>;

export const totpDisableSchema = z.object({
  password: z.string().min(1).max(128),
  code: totpCode,
});
export type TotpDisableInput = z.infer<typeof totpDisableSchema>;

export interface TotpSetupResult {
  /** base32 sir (qo'lda kiritish uchun) */
  secret: string;
  /** Authenticator ilovasi QR'i uchun */
  otpauthUrl: string;
}

export const setPinSchema = z.object({
  password: z.string().min(1).max(128),
  /** 4–6 raqam; null — o'chirish */
  pin: z
    .string()
    .regex(/^\d{4,6}$/, '4–6 raqam')
    .nullable(),
});
export type SetPinInput = z.infer<typeof setPinSchema>;

/** Login parolini o'zgartirish: joriy parol + yangi parol */
export const setPasswordSchema = z.object({
  /** Joriy (eski) parol */
  password: z.string().min(1).max(128),
  /** Yangi parol (kamida 8 belgi) */
  newPassword: z.string().min(8, 'Parol kamida 8 belgi').max(128),
});
export type SetPasswordInput = z.infer<typeof setPasswordSchema>;

/** Qulfni ochish: PIN (o'rnatilgan bo'lsa) yoki parol */
export const panelUnlockSchema = z
  .object({
    pin: z
      .string()
      .regex(/^\d{4,6}$/)
      .optional(),
    password: z.string().min(1).max(128).optional(),
  })
  .refine((v) => !!v.pin !== !!v.password, 'PIN yoki parol (bittasi)');
export type PanelUnlockInput = z.infer<typeof panelUnlockSchema>;

/** Xavfli amal sababi (audit'ga yoziladi) */
export const actionReason = z.string().trim().min(3, 'Sababni yozing').max(200);
