import { z } from 'zod';

/** WebSocket hodisalari (PLAN.md, 9-bo'lim). Nomlar va payload sxemalari faqat shu yerda. */
export const WsNamespace = {
  Agent: '/agent',
  Admin: '/admin',
} as const;

export const ServerToAgentEvent = {
  /** Ulanish tasdiqlangach: PC ma'lumoti */
  Ready: 'agent.ready',
  /** Klub sozlamasi o'zgardi (masalan, texnik rejim PIN'i) */
  Config: 'agent.config',
  QrToken: 'qr.token',
  SessionStart: 'session.start',
  SessionTick: 'session.tick',
  SessionWarning: 'session.warning',
  SessionEnd: 'session.end',
  PcLock: 'pc.lock',
  PcUnlock: 'pc.unlock',
  PcReboot: 'pc.reboot',
} as const;

export const AgentToServerEvent = {
  Hello: 'agent.hello',
  Heartbeat: 'agent.heartbeat',
  SessionEndRequest: 'session.endRequest',
} as const;

export const ServerToAdminEvent = {
  PcStatus: 'pc.status',
  SessionUpdated: 'session.updated',
} as const;

export type ServerToAgentEventName = (typeof ServerToAgentEvent)[keyof typeof ServerToAgentEvent];
export type AgentToServerEventName = (typeof AgentToServerEvent)[keyof typeof AgentToServerEvent];
export type ServerToAdminEventName = (typeof ServerToAdminEvent)[keyof typeof ServerToAdminEvent];

/** Agent heartbeat oralig'i (soniya) */
export const AGENT_HEARTBEAT_SEC = 15;

export const PcStatusValues = ['OFFLINE', 'IDLE', 'IN_USE', 'MAINTENANCE'] as const;
export type PcStatusValue = (typeof PcStatusValues)[number];

export const SessionEndReason = {
  UserRequest: 'USER_REQUEST',
  AgentRequest: 'AGENT_REQUEST',
  NoBalance: 'NO_BALANCE',
  AgentOffline: 'AGENT_OFFLINE',
  Admin: 'ADMIN',
} as const;
export type SessionEndReasonValue = (typeof SessionEndReason)[keyof typeof SessionEndReason];

const isoDate = z.iso.datetime();
/** Pul — tiyin, raqamli satr */
const money = z.string().regex(/^-?\d+$/);

// --- Server → Agent ---
/**
 * Texnik rejim PIN'i (agent offline ham tekshira olishi uchun):
 * PBKDF2-HMAC-SHA256(utf8(pin), hex→bytes(salt), iterations, 32 bayt) hex === hash.
 */
export const agentPinSchema = z.object({
  salt: z.string().regex(/^[0-9a-f]+$/),
  iterations: z.number().int().positive(),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
});
export type AgentPin = z.infer<typeof agentPinSchema>;

export const agentConfigSchema = z.object({
  /** null — PIN o'rnatilmagan (texnik rejimga faqat admin paneldan) */
  adminPin: agentPinSchema.nullable(),
});
export type AgentConfigPayload = z.infer<typeof agentConfigSchema>;

export const agentReadySchema = z.object({
  pcId: z.uuid(),
  number: z.number().int(),
  clubName: z.string(),
  zoneName: z.string(),
  status: z.enum(PcStatusValues),
  config: agentConfigSchema,
});
export type AgentReadyPayload = z.infer<typeof agentReadySchema>;

export const qrTokenSchema = z.object({
  token: z.string(),
  url: z.url(),
  expiresAt: isoDate,
});
export type QrTokenPayload = z.infer<typeof qrTokenSchema>;

/**
 * paidUntil imzosi: HMAC_SHA256(key = sha256(agentKey) hex, `${pcId}|${sessionId}|${paidUntilMs}`) hex.
 * Agent kalitini biladi, server faqat uning hash'ini saqlaydi — ikkalasi ham imzoni hisoblay oladi.
 */
export const sessionStartSchema = z.object({
  sessionId: z.uuid(),
  startedAt: isoDate,
  paidUntil: isoDate,
  balance: money,
  pricePerMinute: money,
  signature: z.string(),
  /** Agent soat farqini hisoblashi uchun */
  serverTime: isoDate,
});
export type SessionStartPayload = z.infer<typeof sessionStartSchema>;

export const sessionTickSchema = z.object({
  sessionId: z.uuid(),
  paidUntil: isoDate,
  balance: money,
  signature: z.string(),
  serverTime: isoDate,
});
export type SessionTickPayload = z.infer<typeof sessionTickSchema>;

export const sessionWarningSchema = z.object({
  sessionId: z.uuid(),
  minutesLeft: z.number().int().nonnegative(),
  balance: money,
});
export type SessionWarningPayload = z.infer<typeof sessionWarningSchema>;

export const sessionEndSchema = z.object({
  sessionId: z.uuid(),
  reason: z.string(),
});
export type SessionEndPayload = z.infer<typeof sessionEndSchema>;

/** `pc.lock`: maintenance=true — "texnik xizmat" ekrani (QR'siz) */
export const pcLockSchema = z.object({ maintenance: z.boolean() });
export type PcLockPayload = z.infer<typeof pcLockSchema>;

// --- Agent → Server ---
export const agentHelloSchema = z.object({
  version: z.string().max(32),
  hostname: z.string().max(128).optional(),
});
export type AgentHelloPayload = z.infer<typeof agentHelloSchema>;

export const sessionEndRequestSchema = z.object({ sessionId: z.uuid() });
export type SessionEndRequestPayload = z.infer<typeof sessionEndRequestSchema>;

// --- Server → Admin ---
export const pcStatusSchema = z.object({
  pcId: z.uuid(),
  clubId: z.uuid(),
  status: z.enum(PcStatusValues),
  lastSeenAt: isoDate.nullable(),
});
export type PcStatusPayload = z.infer<typeof pcStatusSchema>;

export const sessionUpdatedSchema = z.object({
  sessionId: z.uuid(),
  pcId: z.uuid(),
  clubId: z.uuid(),
  userId: z.uuid(),
  status: z.enum(['ACTIVE', 'ENDED', 'FORCE_ENDED']),
  totalCharged: money,
  paidUntil: isoDate,
  endReason: z.string().nullable(),
});
export type SessionUpdatedPayload = z.infer<typeof sessionUpdatedSchema>;
