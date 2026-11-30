import { z } from 'zod';
import { positiveTiyinSchema } from './money';

// --- Auth ---
export const adminLoginSchema = z.object({
  login: z.string().trim().min(3).max(64),
  password: z.string().min(8).max(128),
});
export type AdminLoginInput = z.infer<typeof adminLoginSchema>;

// --- Club ---
export const updateClubSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    address: z.string().trim().max(255).nullable(),
    timezone: z.string().trim().min(1).max(64),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarishi kerak");
export type UpdateClubInput = z.infer<typeof updateClubSchema>;

// --- Zone ---
export const createZoneSchema = z.object({
  name: z.string().trim().min(1).max(64),
});
export type CreateZoneInput = z.infer<typeof createZoneSchema>;
export const updateZoneSchema = createZoneSchema;
export type UpdateZoneInput = CreateZoneInput;

// --- Tariff ---
const minuteOfDay = z.number().int().min(0).max(1439);

const tariffFields = z.object({
  zoneId: z.uuid(),
  name: z.string().trim().min(1).max(64),
  pricePerHour: positiveTiyinSchema,
  activeFromMin: minuteOfDay.nullable().optional(),
  activeToMin: minuteOfDay.nullable().optional(),
  nightPackagePrice: positiveTiyinSchema.nullable().optional(),
  isActive: z.boolean().optional(),
});

const windowBothOrNone = (v: { activeFromMin?: number | null; activeToMin?: number | null }) =>
  (v.activeFromMin == null) === (v.activeToMin == null);
const windowMessage =
  "activeFromMin va activeToMin birga berilishi yoki ikkalasi bo'sh bo'lishi kerak";

export const createTariffSchema = tariffFields.refine(windowBothOrNone, windowMessage);
export type CreateTariffInput = z.infer<typeof createTariffSchema>;

export const updateTariffSchema = tariffFields
  .omit({ zoneId: true })
  .partial()
  .refine(windowBothOrNone, windowMessage);
export type UpdateTariffInput = z.infer<typeof updateTariffSchema>;

// --- PC ---
export const createPcSchema = z.object({
  zoneId: z.uuid(),
  number: z.number().int().min(1).max(9999),
});
export type CreatePcInput = z.infer<typeof createPcSchema>;

export const updatePcSchema = z
  .object({
    zoneId: z.uuid(),
    number: z.number().int().min(1).max(9999),
    /** Faqat texnik rejimga o'tkazish/chiqarish. OFFLINE/IDLE/IN_USE'ni tizim boshqaradi. */
    maintenance: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarishi kerak");
export type UpdatePcInput = z.infer<typeof updatePcSchema>;

// --- Pagination ---
export const ledgerQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  /** Oldingi sahifaning oxirgi yozuvi id'si */
  cursor: z.uuid().optional(),
});
export type LedgerQuery = z.infer<typeof ledgerQuerySchema>;

// --- Session (Mini App) ---
export const startSessionSchema = z.object({
  /** QR'dan olingan token (startapp=pc_<token> dagi <token>) */
  token: z.string().min(16).max(64),
});
export type StartSessionInput = z.infer<typeof startSessionSchema>;

export const sessionHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type SessionHistoryQuery = z.infer<typeof sessionHistoryQuerySchema>;

// --- Mijoz profili (Mini App) ---
/** `Telegram.WebApp.requestContact()` javobidagi imzolangan `response` satri */
export const submitContactSchema = z.object({
  response: z.string().min(10).max(4096),
});
export type SubmitContactInput = z.infer<typeof submitContactSchema>;
