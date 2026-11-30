import { createHash, createHmac, randomBytes } from 'node:crypto';

/** Yangi agent kaliti (faqat bir marta ko'rsatiladi, DB'da hash saqlanadi). */
export function generateAgentKey(): string {
  return 'cpa_' + randomBytes(32).toString('base64url');
}

/** Agent kaliti yuqori entropiyali — sha256 yetarli (parol emas). */
export function hashAgentKey(agentKey: string): string {
  return createHash('sha256').update(agentKey).digest('hex');
}

/**
 * paidUntil imzosi (packages/shared ws-events.ts'dagi tavsifga mos):
 * HMAC_SHA256(key = sha256(agentKey) hex, `${pcId}|${sessionId}|${paidUntilMs}`) hex.
 */
export function signPaidUntil(
  agentKeyHash: string,
  pcId: string,
  sessionId: string,
  paidUntil: Date,
): string {
  return createHmac('sha256', agentKeyHash)
    .update([pcId, sessionId, String(paidUntil.getTime())].join('|'))
    .digest('hex');
}
