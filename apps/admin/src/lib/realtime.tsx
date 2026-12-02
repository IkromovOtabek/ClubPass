'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import { ServerToAdminEvent, WsNamespace } from '@clubpass/shared';
import { t } from '@/i18n';
import { useToast } from '@/components/toast';
import { getToken } from './api';
import { clubKey, useClub } from './club';
import type { OrderView, Pc, PcStatusPayload, SessionUpdatedPayload } from './types';

/** API manzili (WS to'g'ridan-to'g'ri ulanadi; HTTP esa Next proksisi orqali) */
const WS_URL = process.env.NEXT_PUBLIC_API_WS_URL ?? 'http://localhost:4000';
const SOUND_KEY = 'clubpass.admin.sound';

const RealtimeContext = createContext({
  connected: false,
  sound: true,
  setSound: (_v: boolean) => {},
});

/** Yangi buyurtma uchun qisqa signal (fayl kerak emas) */
function beep() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
    osc.start();
    osc.stop(ctx.currentTime + 0.6);
    osc.onended = () => void ctx.close();
  } catch {
    // brauzer ovozga ruxsat bermagan
  }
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

  useEffect(() => {
    const clubId = club.id;
    const socket = io(WS_URL + WsNamespace.Admin, {
      auth: { token: getToken() },
      transports: ['websocket'],
    });
    socket.on('connect', () => {
      setConnected(true);
      // Uzilish paytida o'tkazib yuborilgan o'zgarishlar
      void qc.invalidateQueries({ queryKey: clubKey(clubId) });
    });
    socket.on('disconnect', () => setConnected(false));

    socket.on(ServerToAdminEvent.PcStatus, (p: PcStatusPayload) => {
      if (p.clubId !== clubId) return;
      qc.setQueryData<Pc[]>(clubKey(clubId, 'pcs'), (list) =>
        list?.map((pc) =>
          pc.id === p.pcId ? { ...pc, status: p.status, lastSeenAt: p.lastSeenAt } : pc,
        ),
      );
    });

    socket.on(ServerToAdminEvent.SessionUpdated, (s: SessionUpdatedPayload) => {
      if (s.clubId !== clubId) return;
      void qc.invalidateQueries({ queryKey: clubKey(clubId, 'activeSessions') });
      void qc.invalidateQueries({ queryKey: clubKey(clubId, 'sessions') });
      if (s.payMode === 'CASH' && s.status !== 'ACTIVE') {
        void qc.invalidateQueries({ queryKey: clubKey(clubId, 'shift') });
      }
    });

    socket.on(ServerToAdminEvent.OrderUpdated, (o: OrderView) => {
      if (o.clubId !== clubId) return;
      void qc.invalidateQueries({ queryKey: clubKey(clubId, 'orders') });
      if (o.payMethod === 'CASH') void qc.invalidateQueries({ queryKey: clubKey(clubId, 'shift') });
      if (o.status === 'NEW' && !seenOrders.current.has(o.id)) {
        seenOrders.current.add(o.id);
        toast(t('orders.newAlert', { n: o.pcNumber }), 'info');
        if (soundRef.current) beep();
      }
    });

    return () => {
      socket.disconnect();
      setConnected(false);
    };
  }, [club.id, qc, toast]);

  return (
    <RealtimeContext.Provider
      value={{
        connected,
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
