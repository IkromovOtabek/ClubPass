import { z } from 'zod';
import { positiveTiyinSchema } from './money';

// --- Sodiqlik: bonus, keshbek, promo-kod, tug'ilgan kun ---

/** 0 ham mumkin: tiyin satri → BigInt */
export const nonNegativeTiyinSchema = z
  .string()
  .regex(/^(0|[1-9]\d{0,15})$/, "Summa butun son (tiyin) satri bo'lishi kerak")
  .transform((v) => BigInt(v));

/** Tug'ilgan kun bonusi shu kundan beri o'ynaganlarga beriladi */
export const BIRTHDAY_ACTIVE_DAYS = 90;

const promoCodeValue = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9_-]{3,32}$/, 'Kod 3–32 belgi: lotin harflari, raqam, _ va -');

export const redeemPromoSchema = z.object({ code: promoCodeValue });
export type RedeemPromoInput = z.infer<typeof redeemPromoSchema>;

export const setBirthDateSchema = z.object({
  birthDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Sana YYYY-MM-DD formatida')
    .refine((v) => {
      const d = new Date(v + 'T00:00:00Z');
      if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return false;
      const age = (Date.now() - d.getTime()) / (365.25 * 86_400_000);
      return age >= 5 && age <= 100;
    }, "Sana noto'g'ri"),
});
export type SetBirthDateInput = z.infer<typeof setBirthDateSchema>;

const promoFields = z.object({
  code: promoCodeValue,
  amount: positiveTiyinSchema,
  /** Necha marta ishlatilishi mumkin; bo'sh — cheksiz */
  maxUses: z.number().int().min(1).max(1_000_000).nullable().optional(),
  validFrom: z.iso.datetime({ offset: true }).nullable().optional(),
  validTo: z.iso.datetime({ offset: true }).nullable().optional(),
  isActive: z.boolean().optional(),
});
const validRange = (v: { validFrom?: string | null; validTo?: string | null }) =>
  !v.validFrom || !v.validTo || new Date(v.validFrom) < new Date(v.validTo);

export const createPromoSchema = promoFields.refine(
  validRange,
  'Tugash sanasi boshlanishdan keyin bo‘lsin',
);
export type CreatePromoInput = z.infer<typeof createPromoSchema>;
export const updatePromoSchema = promoFields
  .omit({ code: true })
  .partial()
  .refine(validRange, 'Tugash sanasi boshlanishdan keyin bo‘lsin')
  .refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarishi kerak");
export type UpdatePromoInput = z.infer<typeof updatePromoSchema>;
