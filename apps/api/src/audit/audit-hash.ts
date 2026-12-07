import { createHash } from 'node:crypto';

/** Zanjirning birinchi yozuvi uchun oldingi hash. */
export const AUDIT_GENESIS = '0'.repeat(64);

export interface AuditHashInput {
  clubId: string | null;
  actorId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  data: unknown;
  reason: string | null;
  ip: string | null;
  suspicious: boolean;
  createdAt: Date;
}

/** Kalitlari tartiblangan JSON — jsonb kalit tartibini o'zgartirsa ham hash bir xil chiqadi. */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return (
      '{' +
      Object.keys(obj)
        .filter((k) => obj[k] !== undefined)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonicalJson(obj[k]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}

export function auditHash(prevHash: string, e: AuditHashInput): string {
  const payload = canonicalJson({
    prevHash,
    clubId: e.clubId,
    actorId: e.actorId,
    action: e.action,
    targetType: e.targetType,
    targetId: e.targetId,
    data: e.data ?? null,
    reason: e.reason,
    ip: e.ip,
    suspicious: e.suspicious,
    createdAt: e.createdAt.toISOString(),
  });
  return createHash('sha256').update(payload).digest('hex');
}

const SECRET_KEY = /pass|pin|secret|token|code|key/i;
const MAX_STRING = 300;
const MAX_ITEMS = 50;

/**
 * Audit uchun body/params tozalash: maxfiy maydonlar `***`, BigInt satrga,
 * uzun satrlar va massivlar qisqartiriladi, chuqurlik cheklanadi.
 */
export function sanitizeForAudit(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string')
    return value.length > MAX_STRING ? value.slice(0, MAX_STRING) + '…' : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();
  if (depth >= 4) return '[…]';
  if (Array.isArray(value))
    return value.slice(0, MAX_ITEMS).map((v) => sanitizeForAudit(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = SECRET_KEY.test(k) ? '***' : sanitizeForAudit(v, depth + 1);
    }
    return out;
  }
  return null;
}
