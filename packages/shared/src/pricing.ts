import { z } from 'zod';

// --- Narx qoidalari: hafta kunlari, naqd yaxlitlash, doimiy mijoz chegirmasi ---

/** Hafta kunlari bitmaskasi: Du=1, Se=2, Ch=4, Pa=8, Ju=16, Sh=32, Ya=64. null — har kuni. */
export const WEEKDAY_BITS = [1, 2, 4, 8, 16, 32, 64] as const;
export const ALL_WEEKDAYS = 127;
/** Shanba + yakshanba */
export const WEEKEND_MASK = 32 | 64;

/** 0 = dushanba … 6 = yakshanba (ISO) */
export function weekdayBit(isoWeekdayIndex: number): number {
  return 1 << isoWeekdayIndex;
}

export const weekdaysMaskSchema = z.number().int().min(1).max(ALL_WEEKDAYS);

/** Summani `step`ga karrali qilib yuqoriga yaxlitlash (step 0 — o'zgarmaydi). */
export function roundUpTo(amount: bigint, step: bigint): bigint {
  if (step <= 0n || amount <= 0n) return amount;
  return ((amount + step - 1n) / step) * step;
}

/** Naqd yaxlitlash qadamlari (tiyin): 0, 100, 500, 1000 so'm */
export const CASH_ROUNDING_STEPS = [0n, 10_000n, 50_000n, 100_000n] as const;

/** Doimiy mijoz chegirmasi: shu klubda kamida `hours` soat o'ynaganlarga `pct` % */
export const discountTierSchema = z.object({
  hours: z.number().int().min(1).max(100_000),
  pct: z.number().int().min(1).max(50),
});
export type DiscountTier = z.infer<typeof discountTierSchema>;

export const discountTiersSchema = z
  .array(discountTierSchema)
  .max(10)
  .refine(
    (tiers) => new Set(tiers.map((t) => t.hours)).size === tiers.length,
    'Soatlar takrorlanmasin',
  );

/** O'ynalgan daqiqalarga mos eng katta chegirma foizi (0 — yo'q). */
export function discountPctFor(tiers: readonly DiscountTier[], playedMinutes: number): number {
  let pct = 0;
  for (const t of tiers) {
    if (playedMinutes >= t.hours * 60 && t.pct > pct) pct = t.pct;
  }
  return pct;
}

/** Chegirmali daqiqa narxi (yuqoriga yaxlitlanadi, kamida 1 tiyin). */
export function discountedPrice(price: bigint, pct: number): bigint {
  if (pct <= 0 || price <= 0n) return price;
  const v = (price * BigInt(100 - pct) + 99n) / 100n;
  return v < 1n ? 1n : v;
}
