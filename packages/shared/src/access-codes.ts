import { z } from 'zod';
import { positiveTiyinSchema } from './money';

// --- Bir martalik kirish kodi (Telegram'siz mijoz) ---

/** Kod amal qilish muddati, daqiqa */
export const ACCESS_CODE_TTL_MIN = 30;
/** Bir PC'dan noto'g'ri kod urinishlari — shundan keyin vaqtincha bloklanadi */
export const ACCESS_CODE_MAX_FAILS = 5;
export const ACCESS_CODE_LOCK_MIN = 10;

/**
 * Kassir kod yaratadi: `userId` — mavjud mijoz hamyonidan (telefoni yo'q / Telegram ochilmayapti);
 * aks holda naqd: daqiqa, summa yoki paketdan bittasi (pul smenaga, kod ishlatilganda sessiya).
 */
export const createAccessCodeSchema = z
  .object({
    userId: z.uuid().optional(),
    prepaidMinutes: z
      .number()
      .int()
      .min(1)
      .max(24 * 60)
      .optional(),
    prepaidAmount: positiveTiyinSchema.optional(),
    packageId: z.uuid().optional(),
  })
  .refine((v) => {
    const cash = [v.prepaidMinutes, v.prepaidAmount, v.packageId].filter((x) => x !== undefined);
    return v.userId ? cash.length === 0 : cash.length === 1;
  }, 'Mijoz (hamyon) yoki naqd: daqiqa, summa yoki paketdan bittasini tanlang');
export type CreateAccessCodeInput = z.infer<typeof createAccessCodeSchema>;
