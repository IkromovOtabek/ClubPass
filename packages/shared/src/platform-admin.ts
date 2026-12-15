import { z } from 'zod';
import { actionReason } from './security';

// --- Super admin vositalari: dashboard, moliya, kompyuterlar, audit, xodim xavfsizligi ---

const boolQuery = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();

/** `GET platform/dashboard` — oxirgi N kun (klub kunlari Toshkent vaqtida) */
export const platformDashboardQuerySchema = z.object({
  days: z.coerce.number().int().min(7).max(90).default(30),
});
export type PlatformDashboardQuery = z.infer<typeof platformDashboardQuerySchema>;

/** Diqqat talab qiladigan klub sababi */
export const PlatformAttentionValues = [
  /** Faol/sinovdagi klubda 3 kundan beri birorta PC yo'q */
  'NO_PCS',
  /** PC'lar bor, lekin hech biri onlayn emas */
  'ALL_OFFLINE',
  /** Oxirgi 7 kunda sessiya bo'lmagan */
  'NO_SESSIONS',
  /** Sinov muddati tugagan — faollashtirish kutilmoqda */
  'TRIAL_EXPIRED',
] as const;
export type PlatformAttention = (typeof PlatformAttentionValues)[number];

/** Xodim (klub egasi, admin, kassir) hisobi bo'yicha super admin amallari */
export const PlatformSecurityActionValues = [
  'resetPassword',
  'disable2fa',
  'logout',
  'unlock',
] as const;
export type PlatformSecurityAction = (typeof PlatformSecurityActionValues)[number];

export const platformStaffSecuritySchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('resetPassword'),
    password: z.string().min(8, 'Parol kamida 8 belgi').max(128),
    reason: actionReason,
  }),
  z.object({ action: z.literal('disable2fa'), reason: actionReason }),
  z.object({ action: z.literal('logout'), reason: actionReason }),
  z.object({ action: z.literal('unlock'), reason: actionReason }),
]);
export type PlatformStaffSecurityInput = z.infer<typeof platformStaffSecuritySchema>;

/** `GET platform/finance` — hisob davri (≤ 1 yil) */
export const platformFinanceQuerySchema = z.object({
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
});
export type PlatformFinanceQuery = z.infer<typeof platformFinanceQuerySchema>;

export const PlatformPaymentStatusValues = ['PENDING', 'COMPLETED', 'CANCELLED', 'FAILED'] as const;
export const PlatformPaymentProviderValues = ['CLICK', 'PAYME', 'CASH'] as const;

/** `GET platform/payments` — `cursor` oldingi sahifaning oxirgi `seq`i */
export const platformPaymentsQuerySchema = z.object({
  status: z.enum(PlatformPaymentStatusValues).optional(),
  provider: z.enum(PlatformPaymentProviderValues).optional(),
  clubId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.coerce.number().int().positive().optional(),
});
export type PlatformPaymentsQuery = z.infer<typeof platformPaymentsQuerySchema>;

export const PlatformPcFilterValues = ['offline', 'outdated', 'issues'] as const;
export type PlatformPcFilter = (typeof PlatformPcFilterValues)[number];

/** `GET platform/pcs` — barcha klublar kompyuterlari */
export const platformPcsQuerySchema = z.object({
  clubId: z.uuid().optional(),
  filter: z.enum(PlatformPcFilterValues).optional(),
  /** Kompyuter nomi, IP yoki agent versiyasi */
  q: z.string().trim().max(64).optional(),
});
export type PlatformPcsQuery = z.infer<typeof platformPcsQuerySchema>;

/** `GET platform/audit` — barcha klublar jurnali; `cursor` oldingi sahifaning oxirgi `seq`i */
export const platformAuditQuerySchema = z.object({
  clubId: z.uuid().optional(),
  /** Amal nomi prefiksi (masalan `platform.` yoki `staff.`) */
  action: z.string().trim().min(1).max(80).optional(),
  suspicious: boolQuery,
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z
    .string()
    .regex(/^\d{1,19}$/)
    .optional(),
});
export type PlatformAuditQuery = z.infer<typeof platformAuditQuerySchema>;

/** `POST platform/agent-update` — clubIds bo'lmasa barcha faol/sinovdagi klublar */
export const platformAgentUpdateSchema = z.object({
  clubIds: z.array(z.uuid()).min(1).max(500).optional(),
});
export type PlatformAgentUpdateInput = z.infer<typeof platformAgentUpdateSchema>;
