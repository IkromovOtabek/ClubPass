'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io, type Socket } from 'socket.io-client';
import {
  desktopWakeSchema,
  ServerToAdminEvent,
  WsNamespace,
  type CameraStatusChangedPayload,
  type ScreenStatusChangedPayload,
  type EnrollmentChangedPayload,
  type LanUpdatedPayload,
} from '@clubpass/shared';
import { t } from '@/i18n';
import { useToast } from '@/components/toast';
import { getToken } from './api';
import { announceEvent } from './speech';
import { pushFeed } from './feed';
import { canRelayWake, desktopNotify, desktopWake } from './desktop';
import { clubKey, useClub } from './club';
import type { ChatUpdatedPayload } from '@clubpass/shared';
import type {
  OrderView,
  Pc,
  PcHealthPayload,
  PcStatusPayload,
  SessionUpdatedPayload,
} from './types';

/** API manzili (WS to'g'ridan-to'g'ri ulanadi; HTTP esa Next proksisi orqali). Agentlar ham shu manzilga ulanadi. */
export const WS_URL = process.env.NEXT_PUBLIC_API_WS_URL ?? 'http://localhost:4000';
const SOUND_KEY = 'clubpass.admin.sound';

const RealtimeContext = createContext({
  connected: false,
  sound: true,
  setSound: (_v: boolean) => {},
  /** Admin WS orqali yuborish (javob kutiladi); ulanmagan bo'lsa — null */
  emitWithAck: (_event: string, _payload: unknown): Promise<unknown> => Promise.resolve(null),
});

/** Sessiya tugash sababi → ovozli xabar turi (admin yopgani va sinov tozalashlari — jim) */
function endKind(reason: string | null): 'time' | 'self' | null {
  if (reason === 'USER_REQUEST' || reason === 'AGENT_REQUEST') return 'self';
  if (reason === 'NO_BALANCE' || reason === 'PREPAID_OVER' || reason === 'AGENT_OFFLINE')
    return 'time';
  return null;
}

/**
 * Admin WS (/admin): PC holati, sessiya va buyurtma hodisalari kelganda TanStack Query keshini
 * yangilaydi. Xodim bir nechta klubda bo'lsa, faqat tanlangan klub hodisalari olinadi.
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { club } = useClub();
  const qc = useQueryClient();
  const toast = useToast();
  const [connected, setConnected] = useState(false);
  const [sound, setSoundState] = useState(() => {
    try {
      return localStorage.getItem(SOUND_KEY) !== 'off';
    } catch {
      return true;
    }
  });
  const soundRef = useRef(sound);
  useEffect(() => {
    soundRef.current = sound;
  }, [sound]);
  const seenOrders = useRef(new Set<string>());
  const seenEnds = useRef(new Set<string>());
  const lastPower = useRef(new Map<string, { on: boolean; at: number }>());
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    const clubId = club.id;
    const socket = io(WS_URL + WsNamespace.Admin, {
      auth: (done) =>
        done({ token: getToken(), desktopWakeClubId: canRelayWake() ? clubId : undefined }),
      transports: ['websocket'],
    });
    socketRef.current = socket;
    socket.on('connect', () => {
      setConnected(true);
      // Uzilish paytida o'tkazib yuborilgan o'zgarishlar
      void qc.invalidateQueries({ queryKey: clubKey(clubId) });
    });
    let reconnect: number | undefined;
    socket.on('disconnect', (reason) => {
      setConnected(false);
      if (reason === 'io server disconnect') {
        reconnect = window.setTimeout(() => {
          void qc.invalidateQueries({ queryKey: ['clubs'] });
          if (getToken()) socket.connect();
        }, 1000);
      }
    });

    socket.on(ServerToAdminEvent.DesktopWake, (raw: unknown, ack: (sent: boolean) => void) => {
      if (typeof ack !== 'function') return;
      const p = desktopWakeSchema.safeParse(raw);
      if (!p.success || p.data.clubId !== clubId || !getToken()) return ack(false);
      void desktopWake(p.data.mac).then(ack);
    });

    socket.on(ServerToAdminEvent.PcStatus, (p: PcStatusPayload) => {
      if (p.clubId !== clubId) return;
      // O'chdi / yoqildi: oflayn holatga o'tish yoki undan chiqish (keshdagi oldingi holat bilan)
      const prev = qc.getQueryData<Pc[]>(clubKey(clubId, 'pcs'))?.find((x) => x.id === p.pcId);
      if (prev && (prev.status === 'OFFLINE') !== (p.status === 'OFFLINE')) {
        const on = p.status !== 'OFFLINE';
        const last = lastPower.current.get(p.pcId);
        const now = Date.now();
        // Tarmoq "miltillashi"da (30 s ichida qayta-qayta) takror aytilmaydi
        if (!last || last.on !== on || now - last.at > 30_000) {
          lastPower.current.set(p.pcId, { on, at: now });
          const text = t(on ? 'voice.pcOn' : 'voice.pcOff', { n: prev.number });
          toast(text, 'info');
          pushFeed(clubId, on ? 'pcOn' : 'pcOff', text);
          if (soundRef.current) announceEvent(clubId, on ? 'pcOn' : 'pcOff', prev.number, text);
        }
      }
      qc.setQueryData<Pc[]>(clubKey(clubId, 'pcs'), (list) =>
        list?.map((pc) =>
          pc.id === p.pcId
            ? {
                ...pc,
                status: p.status,
                lastSeenAt: p.lastSeenAt,
                ...(p.online !== undefined && { online: p.online }),
              }
            : pc,
        ),
      );
    });

    socket.on(ServerToAdminEvent.PcHealth, (h: PcHealthPayload) => {
      if (h.clubId !== clubId) return;
      qc.setQueryData<Pc[]>(clubKey(clubId, 'pcs'), (list) =>
        list?.map((pc) => (pc.id === h.pcId ? { ...pc, health: h.health, healthAt: h.at } : pc)),
      );
    });

    socket.on(ServerToAdminEvent.SessionUpdated, (s: SessionUpdatedPayload) => {
      if (s.clubId !== clubId) return;
      void qc.invalidateQueries({ queryKey: clubKey(clubId, 'activeSessions') });
      void qc.invalidateQueries({ queryKey: clubKey(clubId, 'sessions') });
      if (s.payMode === 'CASH' && s.status !== 'ACTIVE') {
        void qc.invalidateQueries({ queryKey: clubKey(clubId, 'shift') });
      }
      // Vaqt tugadi yoki mijoz o'zi yakunladi — ovozli xabar (admin o'zi yopganda emas)
      const kind = s.status === 'ACTIVE' ? null : endKind(s.endReason);
      if (kind && !seenEnds.current.has(s.sessionId)) {
        seenEnds.current.add(s.sessionId);
        const n = qc
          .getQueryData<Pc[]>(clubKey(clubId, 'pcs'))
          ?.find((p) => p.id === s.pcId)?.number;
        if (n !== undefined) {
          const text = t(kind === 'self' ? 'voice.selfEnded' : 'voice.timeOver', { n });
          toast(text, 'info');
          pushFeed(clubId, kind === 'self' ? 'selfEnded' : 'timeOver', text);
          desktopNotify(text);
          if (soundRef.current) {
            announceEvent(clubId, kind === 'self' ? 'selfEnded' : 'timeOver', n, text);
          }
        }
      }
    });

    socket.on(ServerToAdminEvent.PcEnrollment, (e: EnrollmentChangedPayload) => {
      if (e.clubId !== clubId) return;
      void qc.invalidateQueries({ queryKey: clubKey(clubId, 'enrollments') });
      void qc.invalidateQueries({ queryKey: clubKey(clubId, 'enrollTokens') });
      void qc.invalidateQueries({ queryKey: clubKey(clubId, 'pcs') });
    });

    socket.on(ServerToAdminEvent.LanUpdated, (l: LanUpdatedPayload) => {
      if (l.clubId !== clubId) return;
      void qc.invalidateQueries({ queryKey: clubKey(clubId, 'lan') });
      toast(t('connect.lan.done', { n: l.count }), 'info');
    });

    // Kamera oqimi holati (relay agentdan): pleyer xatoni darhol ko'rsatadi
    socket.on(ServerToAdminEvent.CameraStatus, (c: CameraStatusChangedPayload) => {
      if (c.clubId !== clubId) return;
      qc.setQueryData(
        clubKey(clubId, 'cameraStatus'),
        (prev: Record<string, unknown> | undefined) => ({
          ...prev,
          [c.cameraId]: { state: c.state, error: c.error, message: c.message, at: Date.now() },
        }),
      );
      if (c.state === 'error' || c.state === 'live') {
        void qc.invalidateQueries({ queryKey: clubKey(clubId, 'cameras') });
      }
    });

    socket.on(ServerToAdminEvent.PcInfo, (p: { pcId: string; clubId: string }) => {
      if (p.clubId !== clubId) return;
      void qc.invalidateQueries({ queryKey: clubKey(clubId, 'pcs') });
      void qc.invalidateQueries({ queryKey: clubKey(clubId, 'agent-update') });
    });

    socket.on(ServerToAdminEvent.OrderUpdated, (o: OrderView) => {
      if (o.clubId !== clubId) return;
      void qc.invalidateQueries({ queryKey: clubKey(clubId, 'orders') });
      if (o.payMethod === 'CASH') void qc.invalidateQueries({ queryKey: clubKey(clubId, 'shift') });
      // Xodimning o'zi yozgan buyurtmasi uchun "yangi buyurtma" xabari kerak emas
      if (o.status === 'NEW' && !o.byStaff && !seenOrders.current.has(o.id)) {
        seenOrders.current.add(o.id);
        toast(t('orders.newAlert', { n: o.pcNumber }), 'info');
        pushFeed(clubId, 'order', t('orders.newAlert', { n: o.pcNumber }));
        desktopNotify(t('orders.newAlert', { n: o.pcNumber }));
        if (soundRef.current) {
          announceEvent(clubId, 'order', o.pcNumber, t('voice.newOrder', { n: o.pcNumber }));
        }
      }
    });

    // Chat: yangi mijoz xabari yoki "admin chaqirish" — ro'yxat yangilanadi, chaqiruvda ovoz
    socket.on(ServerToAdminEvent.ChatUpdated, (c: ChatUpdatedPayload) => {
      if (c.clubId !== clubId) return;
      void qc.invalidateQueries({ queryKey: clubKey(clubId, 'chats') });
      void qc.invalidateQueries({ queryKey: clubKey(clubId, 'chat', c.threadId) });
      if (c.isCall) {
        const n = c.pcNumber ?? undefined;
        const text = n ? t('voice.callPc', { n }) : t('voice.call');
        toast(n ? text : t('chat.callAlert'), 'info');
        pushFeed(clubId, 'call', n ? text : t('chat.callAlert'));
        desktopNotify(n ? text : t('chat.callAlert'));
        if (soundRef.current) announceEvent(clubId, 'call', n, text);
      }
    });

    // Kompyuter ekrani oqimi holati (agentdan)
    socket.on(ServerToAdminEvent.ScreenStatus, (s: ScreenStatusChangedPayload) => {
      if (s.clubId !== clubId) return;
      const key = clubKey(clubId, 'screenStatus', s.pcId);
      const now = Date.now();
      // Oxirgi xato keyingi starting/live holatlarida ham saqlanadi: ffmpeg qayta-qayta yiqilsa
      // panel uni ko'rsata olsin (aks holda xato bir lahzada almashib ketadi)
      const prev = qc.getQueryData<{ lastError?: unknown }>(key);
      qc.setQueryData(key, {
        state: s.state,
        error: s.error ?? null,
        message: s.message ?? null,
        at: now,
        lastError:
          s.state === 'error'
            ? { error: s.error ?? null, message: s.message ?? null, at: now }
            : (prev?.lastError ?? null),
      });
    });

    return () => {
      window.clearTimeout(reconnect);
      socketRef.current = null;
      socket.disconnect();
      setConnected(false);
    };
  }, [club.id, qc, toast]);

  return (
    <RealtimeContext.Provider
      value={{
        connected,
        emitWithAck: (event, payload) => {
          const s = socketRef.current;
          if (!s?.connected) return Promise.resolve(null);
          return s
            .timeout(5000)
            .emitWithAck(event, payload)
            .catch(() => null);
        },
        sound,
        setSound: (v) => {
          try {
            localStorage.setItem(SOUND_KEY, v ? 'on' : 'off');
          } catch {
            // ahamiyatsiz
          }
          setSoundState(v);
        },
      }}
    >
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime() {
  return useContext(RealtimeContext);
}
