import { z } from 'zod';
import { TIYIN_PER_SUM } from './format';

/**
 * Pul har doim tiyinda, BigInt sifatida. Float ishlatilmaydi.
 * 1 so'm = 100 tiyin. API'da pul JSON'da raqamli satr ("1500000") ko'rinishida uzatiladi.
 */
export type Tiyin = bigint;

export function sumToTiyin(sum: bigint | number): Tiyin {
  if (typeof sum === 'number' && !Number.isInteger(sum)) {
    throw new Error("sumToTiyin: faqat butun so'm qabul qilinadi");
  }
  return BigInt(sum) * TIYIN_PER_SUM;
}

/** Kirishda: musbat butun tiyin, satr sifatida ("1500000") → bigint. */
export const positiveTiyinSchema = z
  .string()
  .regex(/^[1-9]\d{0,15}$/, "Summa musbat butun son (tiyin) satri bo'lishi kerak")
  .transform((v) => BigInt(v));
