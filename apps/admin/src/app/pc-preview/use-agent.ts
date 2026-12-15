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
  chatMessageViewSchema,
  type ChatMessageView,
  pcLockSchema,
  pcScreenshotSchema,
  pcWakeSchema,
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
  /** Admin sessiyani pauzaga qo'ydi: qulf, PC band (QR/kod yo'q) */
  paused: boolean;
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
  /** Klub sozlamasidagi ekran shabloni (null — neon) */
  theme: string | null;
  /** Tema moslamalari (xom; pcThemeOptionsOf bilan tekshiriladi) */
  themeOptions: unknown;
  /** false — admin o'chirgan (pc.shutdown); WoL signali kelganda qayta "yonadi" */
  powered: boolean;
  /** Relay sifatida yuborilgan oxirgi WoL (dev ko'rinish uchun) */
  lastWake?: { mac: string; at: number };
  /** Administrator bilan suhbat va o'qilmagan javoblar */
  chat: ChatMessageView[];
  chatUnread: number;
}

/** Dev: nosozlikni simulyatsiya qilish */
export interface FaultSim {
  disk: boolean;
  hot: boolean;
  mouse: boolean;
}

const initial: AgentView = {
  conn: 'connecting',
  maintenance: false,
  paused: false,
  freeUnlock: false,
  orders: [],
  chat: [],
  chatUnread: 0,
  clockOffset: 0,
  background: null,
  theme: null,
  themeOptions: null,
  powered: true,
};

/** Dev: PC raqamidan barqaror soxta MAC (02:… — mahalliy boshqariladigan manzil) */
export function devMac(pcNumber: number): string {
  return (
    '02:CB:00:00:' +
    [pcNumber >> 8, pcNumber & 255]
      .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
      .join(':')
  );
}

/** Brauzer tablari orasida WoL "magic packet" o'rnini bosadi */
const WOL_CHANNEL = 'clubpass-dev-wol';

/**
 * Brauzerdagi soxta agent: haqiqiy .NET agenti bilan bir xil WS hodisalari.
 * paidUntil imzosi bu yerda tekshirilmaydi — bu faqat ko'rinish uchun dev vosita.
 */
const NO_FAULTS: FaultSim = { disk: false, hot: false, mouse: false };

export function useAgent(agentKey: string, faults: FaultSim = NO_FAULTS) {
  const [view, setView] = useState<AgentView>(initial);
  const [bootId, setBootId] = useState(0);
  const socketRef = useRef<Socket | null>(null);
  const macRef = useRef<string | null>(null);
  const poweredRef = useRef(true);
  const faultsRef = useRef(faults);

  // Holat: ulanganda, har daqiqada va dev nosozlik o'zgarganda yuboriladi
  const sendHealth = () => {
    const socket = socketRef.current;
    if (!socket?.connected) return;
    const f = faultsRef.current;
    socket.emit(AgentToServerEvent.Health, {
      ...(macRef.current && { macAddress: macRef.current }),
      cpuTempC: f.hot ? 92 : 58,
      diskFreePct: f.disk ? 4 : 42,
      ramUsedPct: 47,
      mouse: !f.mouse,
      keyboard: true,
    });
  };
  useEffect(() => {
    faultsRef.current = faults;
    sendHealth();
  }, [faults]);

  // O'chiq "kompyuter" WoL signalini kutadi (boshqa tabdagi relay yuboradi)
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(WOL_CHANNEL);
    ch.onmessage = (e: MessageEvent<{ mac: string }>) => {
      if (!poweredRef.current && e.data.mac === macRef.current) {
        poweredRef.current = true;
        setView((v) => ({ ...v, powered: true, conn: 'connecting' }));
        setBootId((n) => n + 1);
      }
    };
    return () => ch.close();
  }, []);

  useEffect(() => {
    if (!poweredRef.current) return;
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
      macRef.current = devMac(ready.number);
      setTimeout(sendHealth, 0);
      patch({
        conn: 'online',
        error: undefined,
        ready,
        maintenance: ready.status === 'MAINTENANCE',
        paused: false,
        background: ready.config.background ?? null,
        theme: ready.config.theme ?? null,
        themeOptions: ready.config.themeOptions ?? null,
      });
      void loadCatalog();
    });
    socket.on(ServerToAgentEvent.Config, (raw: unknown) => {
      const cfg = agentConfigSchema.parse(raw);
      patch({
        background: cfg.background ?? null,
        theme: cfg.theme ?? null,
        themeOptions: cfg.themeOptions ?? null,
      });
    });
    // QR faqat bo'sh qulf uchun: sessiya/pauzada kelgani (server poygasi) e'tiborsiz
    socket.on(ServerToAgentEvent.QrToken, (raw: unknown) => {
      const qr = qrTokenSchema.parse(raw);
      patch((v) => (v.session || v.paused ? {} : { qr }));
    });
    socket.on(ServerToAgentEvent.CatalogUpdated, () => void loadCatalog());
    // Brauzer agenti ekranni ushlay olmaydi — admin kutib qolmasin, sabab bilan javob
    socket.on(ServerToAgentEvent.PcScreenshot, (raw: unknown) => {
      const p = pcScreenshotSchema.parse(raw);
      socket.emit(AgentToServerEvent.Screenshot, {
        requestId: p.requestId,
        error: 'Brauzerdagi sinov agentida ekran rasmi yo‘q (faqat Windows agent)',
      });
    });
    socket.on(ServerToAgentEvent.PcUnlock, () =>
      patch({ freeUnlock: true, maintenance: false, paused: false }),
    );
    socket.on(ServerToAgentEvent.PcLock, (raw: unknown) => {
      const p = pcLockSchema.parse(raw);
      // Eski QR bekor qilingan: PC bo'shasa server yangisini yuboradi (pauzada — QR'siz qulf)
      patch({
        maintenance: p.maintenance,
        paused: p.paused === true,
        freeUnlock: false,
        session: undefined,
        qr: undefined,
      });
    });
    socket.on(ServerToAgentEvent.SessionStart, (raw: unknown) => {
      const p = sessionStartSchema.parse(raw);
      patch((v) => {
        // Shu sessiyaning resync'i (qayta ulanish, pauza, vaqt qo'shish) — buyurtma va chat saqlanadi
        const same = v.session?.id === p.sessionId;
        return {
          clockOffset: Date.parse(p.serverTime) - Date.now(),
          endedReason: undefined,
          warningMinutes: undefined,
          freeUnlock: false,
          paused: false,
          orders: same ? v.orders : [],
          chat: same ? v.chat : [],
          chatUnread: same ? v.chatUnread : 0,
          // Ekrandagi QR bekor qilingan — sessiya tugagach server yangisini yuboradi
          qr: undefined,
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
        };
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
                ...(p.pricePerMinute && { pricePerMinute: p.pricePerMinute }),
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
    socket.on(ServerToAgentEvent.PcShutdown, () => {
      // "Kompyuter o'chdi": aloqa uziladi, ekran qora
      poweredRef.current = false;
      patch({ powered: false, session: undefined, freeUnlock: false, conn: 'offline' });
      socket.disconnect();
    });
    socket.on(ServerToAgentEvent.PcWake, (raw: unknown) => {
      // Relay: shu tarmoqdagi PC'ga magic packet (dev — BroadcastChannel)
      const p = pcWakeSchema.parse(raw);
      if (typeof BroadcastChannel !== 'undefined') {
        const ch = new BroadcastChannel(WOL_CHANNEL);
        ch.postMessage({ mac: p.mac });
        ch.close();
      }
      patch({ lastWake: { mac: p.mac, at: Date.now() } });
    });
    socket.on(ServerToAgentEvent.OrderUpdated, (raw: unknown) => {
      const o = raw as OrderView;
      patch((v) => ({ orders: [o, ...v.orders.filter((x) => x.id !== o.id)] }));
    });
    // Administrator javobi
    socket.on(ServerToAgentEvent.ChatMessage, (raw: unknown) => {
      const m = chatMessageViewSchema.parse(raw);
      patch((v) => ({ chat: [...v.chat, m], chatUnread: v.chatUnread + 1 }));
    });

    const hb = setInterval(
      () => socket.connected && socket.emit(AgentToServerEvent.Heartbeat, {}),
      AGENT_HEARTBEAT_SEC * 1000,
    );
    const healthTimer = setInterval(sendHealth, 60_000);
    return () => {
      clearInterval(hb);
      clearInterval(healthTimer);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [agentKey, bootId]);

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

  /** Administratorga xabar yoki chaqiruv */
  const chatSend = async (body: string, isCall = false) => {
    const res = (await socketRef.current?.emitWithAck(AgentToServerEvent.ChatSend, {
      body,
      isCall,
    })) as { ok: boolean; messages?: ChatMessageView[]; error?: string } | undefined;
    if (res?.ok && res.messages) setView((v) => ({ ...v, chat: res.messages!, chatUnread: 0 }));
    return res ?? { ok: false, error: 'offline' };
  };

  /** Suhbat ochilganda: tarix va o'qildi */
  const chatOpen = async () => {
    const res = (await socketRef.current?.emitWithAck(AgentToServerEvent.ChatHistory, {})) as
      { ok: boolean; messages?: ChatMessageView[] } | undefined;
    setView((v) => ({ ...v, chat: res?.messages ?? v.chat, chatUnread: 0 }));
  };

  /** Qulf ekranida kassir bergan bir martalik kod */
  const codeLogin = async (code: string) => {
    const res = (await socketRef.current?.emitWithAck(AgentToServerEvent.CodeLogin, { code })) as
      { ok: boolean; error?: string } | undefined;
    return res ?? { ok: false, error: 'offline' };
  };

  return { view, requestEnd, order, codeLogin, chatSend, chatOpen };
}
