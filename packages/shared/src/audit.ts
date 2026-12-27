import { z } from 'zod';

// --- Audit log (xodim amallari jurnali, hash-zanjir) ---

/**
 * "Shubhali" amallar — pul yoki nazoratni chetlab o'tishga olib kelishi mumkin bo'lganlar.
 * Admin panelda alohida filtr bilan ko'rsatiladi. Nomlar: `<controller>.<handler>[.<tur>]`.
 */
export const SUSPICIOUS_AUDIT_ACTIONS: readonly string[] = [
  'pcs.command.unlock',
  'pcs.rotateAgentKey',
  'pcs.remove',
  'orders.action.cancel',
  'accessCodes.cancel',
  'bookings.cancel',
  'menu.moveStock.ADJUST',
  'staff.create',
  'staff.update',
  'staff.remove',
  'clubs.update',
  'pcs.freeTime',
  'pcs.openFreeSession',
  'pcs.penalty',
  'shifts.withdraw',
  'customers.adjust',
  'customers.import',
  'screen.watch',
  'glavniy.createCode',
  'glavniy.unlink',
  'platform.security.resetPassword',
  'platform.security.disable2fa',
  'platform.security.logout',
  'platform.security.unlock',
];

export function isSuspiciousAudit(action: string): boolean {
  return SUSPICIOUS_AUDIT_ACTIONS.includes(action);
}

/** Sana: YYYY-MM-DD (klub vaqt mintaqasida) */
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Sana YYYY-MM-DD formatida');

export const auditQuerySchema = z.object({
  actorId: z.uuid().optional(),
  /** Amal nomi prefiksi (masalan `staff.` yoki `pcs.command`) */
  action: z.string().trim().min(1).max(80).optional(),
  suspicious: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  from: dateOnly.optional(),
  to: dateOnly.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Oldingi sahifaning oxirgi yozuvi `seq`i */
  cursor: z
    .string()
    .regex(/^\d{1,19}$/)
    .optional(),
});
export type AuditQuery = z.infer<typeof auditQuerySchema>;

export interface AuditEntryDto {
  seq: string;
  action: string;
  actor: { id: string; login: string | null; firstName: string | null } | null;
  targetType: string | null;
  targetId: string | null;
  data: unknown;
  reason: string | null;
  ip: string | null;
  suspicious: boolean;
  createdAt: string;
}

export interface AuditVerifyResult {
  ok: boolean;
  checked: number;
  /** Zanjir buzilgan birinchi yozuv (ok=false bo'lsa) */
  brokenAt: string | null;
}
