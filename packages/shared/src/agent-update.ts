import { z } from 'zod';
import { AgentUpdateStateValues } from './ws-events';

/** Versiyalarni solishtirish ("0.1.10" > "0.1.9"); noto'g'ri satr — 0.0.0 */
export function compareVersions(
  a: string | null | undefined,
  b: string | null | undefined,
): number {
  const parse = (v: string | null | undefined) => {
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec((v ?? '').trim());
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

/** Agent eskirgan: versiyasi ma'lum va oxirgisidan past (ma'lum emas — ham eski hisoblanadi) */
export function isAgentOutdated(
  current: string | null | undefined,
  latest: string | null | undefined,
): boolean {
  if (!latest) return false;
  return compareVersions(current, latest) < 0;
}

/** `POST clubs/:clubId/agent-update` — pcIds bo'lmasa klubdagi barcha eskirgan PC'lar */
export const agentUpdateRequestSchema = z.object({
  pcIds: z.array(z.uuid()).min(1).max(500).optional(),
});
export type AgentUpdateRequest = z.infer<typeof agentUpdateRequestSchema>;

export interface AgentUpdatePcView {
  pcId: string;
  number: number;
  hostname: string | null;
  agentVersion: string | null;
  online: boolean;
  outdated: boolean;
  /** Oxirgi holat (agent xabari, 24 soat saqlanadi) */
  update: {
    version: string;
    state: (typeof AgentUpdateStateValues)[number];
    error: string | null;
    at: string;
  } | null;
}

export interface AgentUpdateOverview {
  /** Serverdagi arxiv versiyasi; null — avto-yangilash mavjud emas */
  latest: { version: string; sizeBytes: number } | null;
  /** «Hammasini yangilash» bosilgan: oflayn PC'lar ulanganda yangilanadi */
  rolloutVersion: string | null;
  pcs: AgentUpdatePcView[];
}

export interface AgentUpdateResult {
  /** Hozir yangilash buyrug'i yuborilgan onlayn PC'lar */
  sent: number;
  /** Oflayn — ulanganda yangilanadi */
  queued: number;
}
