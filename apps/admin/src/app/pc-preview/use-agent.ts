'use client';

import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  AGENT_HEARTBEAT_SEC,
  AgentToServerEvent,
  ServerToAgentEvent,
  WsNamespace,
  agentConfigSchema,
  agentReadySchema,
  catalogSchema,
  pcLockSchema,
  qrTokenSchema,
  sessionEndSchema,
  sessionStartSchema,
  sessionTickSchema,
  sessionWarningSchema,
  type AgentReadyPayload,
  type CatalogPayload,
  type OrderView,
  type QrTokenPayload,
} from '@clubpass/shared';

export const WS_URL = process.env.NEXT_PUBLIC_API_WS_URL ?? 'http://localhost:4000';

export interface AgentSession {
  id: string;
  payMode: 'WALLET' | 'CASH';
  startedAt: number;
  paidUntil: number;
  balance: string;
  totalCharged: string;
  pricePerMinute: string;
  prepaidMinutes: number | null;
  /** Naqd, summa bilan ochilgan: mijoz bergan summa (tiyin) */
  prepaidAmount: string | null;
}

export interface AgentView {
  conn: 'connecting' | 'online' | 'offline' | 'error';
  error?: string;
  ready?: AgentReadyPayload;
  maintenance: boolean;
  /** Admin "sessiyasiz ochish" (texnik rejim) */
  freeUnlock: boolean;
  qr?: QrTokenPayload;
  session?: AgentSession;
  warningMinutes?: number;
  endedReason?: string;
  catalog?: CatalogPayload;
  orders: OrderView[];
  /** server vaqti − lokal vaqt, ms */
  clockOffset: number;
  /** Klub sozlamasidagi ekran foni (null — standart) */
  background: string | null;
}

const initial: AgentView = {
  conn: 'connecting',
  maintenance: false,
  freeUnlock: false,
  orders: [],
  clockOffset: 0,
  background: null,
};

/**
 * Brauzerdagi soxta agent: haqiqiy .NET agenti bilan bir xil WS hodisalari.
 * paidUntil imzosi bu yerda tekshirilmaydi — bu faqat ko'rinish uchun dev vosita.
 */
export function useAgent(agentKey: string) {
  const [view, setView] = useState<AgentView>(initial);
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    const socket = io(WS_URL + WsNamespace.Agent, {
      auth: { agentKey },
      transports: ['websocket'],
    });
    socketRef.current = socket;
    const patch = (p: Partial<AgentView> | ((v: AgentView) => Partial<AgentView>)) =>
      setView((v) => ({ ...v, ...(typeof p === 'function' ? p(v) : p) }));

    const loadCatalog = async () => {
      const res = (await socket.emitWithAck(AgentToServerEvent.CatalogGet, {})) as {
        ok: boolean;
        catalog?: unknown;
      };
      if (res.ok) patch({ catalog: catalogSchema.parse(res.catalog) });
    };

    socket.on('connect_error', (err) => patch({ conn: 'error', error: err.message }));
    socket.on('disconnect', () => patch({ conn: 'offline' }));
    socket.on(ServerToAgentEvent.Ready, (raw: unknown) => {
      const ready = agentReadySchema.parse(raw);
      patch({
        conn: 'online',
        error: undefined,
        ready,
        maintenance: ready.status === 'MAINTENANCE',
        background: ready.config.background ?? null,
      });
      void loadCatalog();
    });
    socket.on(ServerToAgentEvent.Config, (raw: unknown) => {
      patch({ background: agentConfigSchema.parse(raw).background ?? null });
    });
    socket.on(ServerToAgentEvent.QrToken, (raw: unknown) =>
      patch({ qr: qrTokenSchema.parse(raw) }),
    );
    socket.on(ServerToAgentEvent.CatalogUpdated, () => void loadCatalog());
    socket.on(ServerToAgentEvent.PcUnlock, () => patch({ freeUnlock: true, maintenance: false }));
    socket.on(ServerToAgentEvent.PcLock, (raw: unknown) => {
      const p = pcLockSchema.parse(raw);
      patch({ maintenance: p.maintenance, freeUnlock: false, session: undefined });
    });
    socket.on(ServerToAgentEvent.SessionStart, (raw: unknown) => {
      const p = sessionStartSchema.parse(raw);
      patch({
        clockOffset: Date.parse(p.serverTime) - Date.now(),
        endedReason: undefined,
        warningMinutes: undefined,
        freeUnlock: false,
        orders: [],
        session: {
          id: p.sessionId,
          payMode: p.payMode,
          startedAt: Date.parse(p.startedAt),
          paidUntil: Date.parse(p.paidUntil),
          balance: p.balance,
          totalCharged: p.totalCharged,
          prepaidMinutes: p.prepaidMinutes,
          pricePerMinute: p.pricePerMinute,
          prepaidAmount: p.prepaidAmount ?? null,
        },
      });
    });
    socket.on(ServerToAgentEvent.SessionTick, (raw: unknown) => {
      const p = sessionTickSchema.parse(raw);
      patch((v) =>
        v.session?.id === p.sessionId
          ? {
              clockOffset: Date.parse(p.serverTime) - Date.now(),
              session: {
                ...v.session,
                paidUntil: Date.parse(p.paidUntil),
                balance: p.balance,
                totalCharged: p.totalCharged,
              },
            }
          : {},
      );
    });
    socket.on(ServerToAgentEvent.SessionWarning, (raw: unknown) => {
      patch({ warningMinutes: sessionWarningSchema.parse(raw).minutesLeft });
    });
    socket.on(ServerToAgentEvent.SessionEnd, (raw: unknown) => {
      patch({ session: undefined, endedReason: sessionEndSchema.parse(raw).reason });
    });
    socket.on(ServerToAgentEvent.OrderUpdated, (raw: unknown) => {
      const o = raw as OrderView;
      patch((v) => ({ orders: [o, ...v.orders.filter((x) => x.id !== o.id)] }));
    });

    const hb = setInterval(
      () => socket.connected && socket.emit(AgentToServerEvent.Heartbeat, {}),
      AGENT_HEARTBEAT_SEC * 1000,
    );
    return () => {
      clearInterval(hb);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [agentKey]);

  const requestEnd = async (sessionId: string) => {
    await socketRef.current?.emitWithAck(AgentToServerEvent.SessionEndRequest, { sessionId });
  };

  const order = async (input: {
    sessionId: string;
    payMethod: 'WALLET' | 'CASH';
    items: { menuItemId: string; qty: number }[];
    note: string | null;
  }) => {
    const res = (await socketRef.current?.emitWithAck(AgentToServerEvent.OrderCreate, input)) as
      { ok: boolean; order?: OrderView; error?: string } | undefined;
    if (res?.ok && res.order) {
      const o = res.order;
      setView((v) => ({ ...v, orders: [o, ...v.orders.filter((x) => x.id !== o.id)] }));
    }
    return res ?? { ok: false, error: 'offline' };
  };

  return { view, requestEnd, order };
}
