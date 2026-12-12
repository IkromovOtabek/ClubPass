import { z } from 'zod';
import { positiveTiyinSchema } from './money';

// --- Bir martalik kirish kodi (Telegram'siz mijoz) ---

/** Kod amal qilish muddati, daqiqa */
export const ACCESS_CODE_TTL_MIN = 30;
/** Bir PC'dan noto'g'ri kod urinishlari — shundan keyin vaqtincha bloklanadi */
export const ACCESS_CODE_MAX_FAILS = 5;
export const ACCESS_CODE_LOCK_MIN = 10;

/**
 * Kassir naqd kod uchun daqiqa, summa yoki paketdan bittasini tanlaydi.
 * Mijoz hamyondan foydalanishni Telegram orqali shaxsan tasdiqlaydi.
 */
export const createAccessCodeSchema = z
  .strictObject({
    prepaidMinutes: z
      .number()
      .int()
      .min(1)
      .max(24 * 60)
      .optional(),
    prepaidAmount: positiveTiyinSchema.optional(),
    packageId: z.uuid().optional(),
  })
  .refine(
    (v) =>
      [v.prepaidMinutes, v.prepaidAmount, v.packageId].filter((x) => x !== undefined).length === 1,
    'Daqiqa, summa yoki paketdan bittasini tanlang',
  );
export type CreateAccessCodeInput = z.infer<typeof createAccessCodeSchema>;
