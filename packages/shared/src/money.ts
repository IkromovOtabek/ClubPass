/**
 * Pul har doim tiyinda, BigInt sifatida. Float ishlatilmaydi.
 * 1 so'm = 100 tiyin.
 */
export type Tiyin = bigint;

export const TIYIN_PER_SUM = 100n;

export function sumToTiyin(sum: bigint | number): Tiyin {
  if (typeof sum === 'number' && !Number.isInteger(sum)) {
    throw new Error("sumToTiyin: faqat butun so'm qabul qilinadi");
  }
  return BigInt(sum) * TIYIN_PER_SUM;
}
