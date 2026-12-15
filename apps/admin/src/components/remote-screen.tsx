'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Expand, Loader2, MonitorPlay, MousePointer2, RefreshCw, VideoOff } from 'lucide-react';
import {
  AdminToServerEvent,
  SCREEN_KEEPALIVE_SEC,
  type ScreenInputEvent,
  type ScreenState,
  type ScreenWatchResult,
} from '@clubpass/shared';
import { api, ApiError, errorText } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { cn } from '@/lib/cn';
import { useRealtime } from '@/lib/realtime';
import { t, type TextKey } from '@/i18n';
import { Button, Dialog, Input } from '@/components/ui';
import { whep, WhepError } from '@/components/camera-player';

/** Agent ffmpeg'ni ishga tushirib oqim chiqarguncha WHEP 404 qaytaradi */
const WAIT_STREAM_MS = 30_000;
const RETRY_MS = 1_500;
/** Kiritish hodisalari shu oraliqda bitta paket bo'lib yuboriladi */
const FLUSH_MS = 30;

type Phase = { kind: 'connecting' } | { kind: 'live' } | { kind: 'error'; message: string };

interface AgentStatus {
  state: ScreenState;
  error: string | null;
  message: string | null;
  at: number;
  /** Oxirgi xato — keyingi starting/live holatlarida ham saqlanadi (realtime.tsx) */
  lastError?: { error: string | null; message: string | null; at: number } | null;
}

/** Shu muddat ichida xato bo'lgan bo'lsa, oqim jonli ko'rinsa ham ogohlantirish chiqadi */
const RECENT_ERROR_MS = 30_000;

function screenErrorText(code: string | null, message?: string | null): string {
  if (!code) return message || t('screen.noStream');
  const key = ('screen.err.' + code) as TextKey;
  const text = t(key);
  return text === key ? message || code : text;
}

/**
 * Kompyuter ekranini jonli ko'rish va (ruxsat bo'lsa) boshqarish. Avval sabab so'raladi (audit),
 * keyin `screen/watch` → WHEP (WebRTC) → har 10 s keepalive; yopilganda `screen/stop`.
 */
export function RemoteScreenDialog({
  pcId,
  n,
  onClose,
}: {
  pcId: string;
  n: number;
  onClose: () => void;
}) {
  const [session, setSession] = useState<{ reason: string; control: boolean } | null>(null);
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('screen.title', { n })}
      className={session ? 'max-w-6xl' : 'max-w-lg'}
      footer={
        <Button variant="outline" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      {session ? (
        <RemoteScreen pcId={pcId} reason={session.reason} wantControl={session.control} />
      ) : (
        <StartForm onStart={setSession} />
      )}
    </Dialog>
  );
}

function StartForm({ onStart }: { onStart: (s: { reason: string; control: boolean }) => void }) {
  const [reason, setReason] = useState('');
  const [control, setControl] = useState(true);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim().length >= 3) onStart({ reason: reason.trim(), control });
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="block space-y-1 text-sm">
        <span className="font-medium">{t('screen.reason')}</span>
        <Input
          autoFocus
          value={reason}
          maxLength={200}
          placeholder={t('screen.reasonHint')}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={control} onChange={(e) => setControl(e.target.checked)} />
        {t('screen.control')}
      </label>
      <p className="text-muted-foreground text-xs">{t('screen.privacy')}</p>
      <Button type="submit" variant="blue" disabled={reason.trim().length < 3}>
        <MonitorPlay className="h-4 w-4" />
        {t('screen.start')}
      </Button>
    </form>
  );
}

function RemoteScreen({
  pcId,
  reason,
  wantControl,
}: {
  pcId: string;
  reason: string;
  wantControl: boolean;
}) {
  const { base, club } = useClub();
  const { emitWithAck } = useRealtime();
  const videoRef = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'connecting' });
  const [control, setControl] = useState(false);
  const [controlLost, setControlLost] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const controlRef = useRef(false);
  useEffect(() => {
    controlRef.current = control;
  }, [control]);

  const { data: agentStatus } = useQuery<AgentStatus | null>({
    queryKey: clubKey(club.id, 'screenStatus', pcId),
    queryFn: () => null,
    enabled: false,
  });

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let cancelled = false;
    let pc: RTCPeerConnection | null = null;
    let keepalive: ReturnType<typeof setInterval> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const sleep = (ms: number) => new Promise((r) => (retryTimer = setTimeout(r, ms)));
    const url = `${base}/pcs/${pcId}/screen`;
    // Qayta ulanishda boshqaruv faqat avval olingan bo'lsa so'raladi
    const askControl = attempt === 0 ? wantControl : controlRef.current;

    const run = async () => {
      setPhase({ kind: 'connecting' });
      let w: ScreenWatchResult;
      try {
        w = await api<ScreenWatchResult>(url + '/watch', {
          method: 'POST',
          body: { control: askControl, reason },
        });
      } catch (e) {
        if (cancelled) return;
        // Boshqaruv band — faqat ko'rish bilan davom etamiz
        if (askControl && e instanceof ApiError && e.status === 409 && attempt === 0) {
          setControlLost(true);
          try {
            w = await api<ScreenWatchResult>(url + '/watch', {
              method: 'POST',
              body: { control: false, reason },
            });
          } catch (e2) {
            if (!cancelled) setPhase({ kind: 'error', message: errorText(e2) });
            return;
          }
        } else {
          setPhase({ kind: 'error', message: errorText(e) });
          return;
        }
      }
      if (cancelled) return;
      setControl(w.control);
      keepalive = setInterval(() => {
        void api<{ ok: boolean; control: boolean }>(url + '/keepalive', {
          method: 'POST',
          body: { control: controlRef.current },
        })
          .then((r) => {
            if (cancelled) return;
            if (controlRef.current && !r.control) {
              setControl(false);
              setControlLost(true);
            }
            if (!r.ok) retryLater(2000);
          })
          .catch(() => undefined);
      }, SCREEN_KEEPALIVE_SEC * 1000);

      const deadline = Date.now() + WAIT_STREAM_MS;
      while (!cancelled) {
        try {
          pc = await whep(w.whepUrl, w.token, video);
          break;
        } catch (e) {
          if (cancelled) return;
          if (e instanceof WhepError && e.status === 401) return void retryLater(1000);
          if (Date.now() > deadline) {
            setPhase({ kind: 'error', message: t('screen.noStream') });
            return;
          }
          await sleep(RETRY_MS);
        }
      }
      if (cancelled || !pc) return;
      const conn = pc;
      conn.onconnectionstatechange = () => {
        if (cancelled) return;
        if (conn.connectionState === 'connected') setPhase({ kind: 'live' });
        if (conn.connectionState === 'failed' || conn.connectionState === 'closed')
          retryLater(2000);
      };
      video.onplaying = () => !cancelled && setPhase({ kind: 'live' });
    };

    const retryLater = (ms: number) => {
      if (cancelled) return;
      cleanup();
      retryTimer = setTimeout(() => setAttempt((a) => a + 1), ms);
    };
    const cleanup = () => {
      clearInterval(keepalive);
      pc?.close();
      pc = null;
    };

    void run();
    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      cleanup();
      video.srcObject = null;
      video.onplaying = null;
    };
  }, [base, pcId, reason, wantControl, attempt]);

  // Oyna yopilganda — boshqaruv bo'shaydi, agent oqimni to'xtatadi
  useEffect(
    () => () => {
      void api(`${base}/pcs/${pcId}/screen/stop`, { method: 'POST', body: {} }).catch(
        () => undefined,
      );
    },
    [base, pcId],
  );

  // --- Kiritish ---
  const queue = useRef<ScreenInputEvent[]>([]);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const heldKeys = useRef(new Set<string>());
  const heldButtons = useRef(new Set<number>());
  const failures = useRef(0);

  const flush = useCallback(() => {
    clearTimeout(flushTimer.current);
    flushTimer.current = undefined;
    while (queue.current.length) {
      const events = queue.current.splice(0, 64);
      void emitWithAck(AdminToServerEvent.ScreenInput, { pcId, events }).then((ack) => {
        const ok = !!(ack && (ack as { ok?: boolean }).ok);
        failures.current = ok ? 0 : failures.current + 1;
        if (failures.current >= 3 && controlRef.current) {
          setControl(false);
          setControlLost(true);
        }
      });
    }
  }, [emitWithAck, pcId]);

  const push = useCallback(
    (ev: ScreenInputEvent) => {
      if (!controlRef.current) return;
      const q = queue.current;
      // Ketma-ket harakatlar — faqat oxirgisi
      if (ev.t === 'move' && q.at(-1)?.t === 'move') q[q.length - 1] = ev;
      else q.push(ev);
      if (q.length >= 64) flush();
      else flushTimer.current ??= setTimeout(flush, FLUSH_MS);
    },
    [flush],
  );

  /** Ekrandagi nuqta → kadr ichidagi 0..1 (object-contain chetlari hisobga olinadi) */
  const toFrame = (clientX: number, clientY: number) => {
    const v = videoRef.current;
    if (!v || !v.videoWidth || !v.videoHeight) return null;
    const r = v.getBoundingClientRect();
    const scale = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
    const w = v.videoWidth * scale;
    const h = v.videoHeight * scale;
    const x = (clientX - r.left - (r.width - w) / 2) / w;
    const y = (clientY - r.top - (r.height - h) / 2) / h;
    if (x < 0 || y < 0 || x > 1 || y > 1) return null;
    return { x, y };
  };

  const releaseAll = useCallback(() => {
    for (const code of heldKeys.current) push({ t: 'key', code, down: false });
    heldKeys.current.clear();
    for (const b of heldButtons.current) push({ t: 'up', x: 0, y: 0, b });
    heldButtons.current.clear();
  }, [push]);

  // Boshqaruv tugasa yoki oyna yopilsa bosilgan tugmalar qolib ketmasin
  useEffect(() => {
    if (!control) releaseAll();
  }, [control, releaseAll]);
  useEffect(
    () => () => {
      releaseAll();
      flush();
      clearTimeout(flushTimer.current);
    },
    [releaseAll, flush],
  );

  // Oqim ulanib-uzilib tursa (ffmpeg yiqilib qayta ishga tushadi) — oxirgi xato pastda ko'rinadi
  const [now, setNow] = useState(() => Date.now());
  const lastError = agentStatus?.lastError ?? null;
  useEffect(() => {
    if (!lastError) return;
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, [lastError]);
  const recentError =
    phase.kind === 'live' && lastError && now - lastError.at < RECENT_ERROR_MS ? lastError : null;

  const shownError =
    phase.kind !== 'live' && agentStatus?.state === 'error'
      ? screenErrorText(agentStatus.error, agentStatus.message)
      : phase.kind === 'error'
        ? phase.message
        : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {control ? (
          <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-1 text-amber-700 dark:text-amber-300">
            <MousePointer2 className="h-3 w-3" />
            {t('screen.controlOn')}
          </span>
        ) : (
          <span className="text-muted-foreground rounded bg-black/5 px-2 py-1 dark:bg-white/10">
            {t('screen.viewOnly')}
          </span>
        )}
        {controlLost && !control && <span className="text-danger">{t('screen.controlLost')}</span>}
      </div>
      <div
        ref={boxRef}
        tabIndex={control ? 0 : -1}
        className={cn(
          'group relative aspect-video w-full overflow-hidden rounded-lg bg-black outline-none',
          control && 'focus:ring-2 focus:ring-amber-500',
        )}
        onKeyDown={(e) => {
          if (!control || (e.repeat && heldKeys.current.has(e.nativeEvent.code))) {
            if (control) e.preventDefault();
            return;
          }
          const code = e.nativeEvent.code;
          if (!/^[A-Za-z0-9]{1,24}$/.test(code)) return;
          e.preventDefault();
          heldKeys.current.add(code);
          push({ t: 'key', code, down: true });
        }}
        onKeyUp={(e) => {
          if (!control) return;
          const code = e.nativeEvent.code;
          if (!heldKeys.current.has(code)) return;
          e.preventDefault();
          heldKeys.current.delete(code);
          push({ t: 'key', code, down: false });
        }}
        onBlur={releaseAll}
      >
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          className={cn(
            'h-full w-full object-contain',
            phase.kind !== 'live' && 'opacity-30',
            control && 'cursor-crosshair',
          )}
          onContextMenu={(e) => control && e.preventDefault()}
          onPointerMove={(e) => {
            const p = toFrame(e.clientX, e.clientY);
            if (p) push({ t: 'move', ...p });
          }}
          onPointerDown={(e) => {
            if (!control) return;
            boxRef.current?.focus();
            const p = toFrame(e.clientX, e.clientY);
            if (!p || e.button > 2) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            heldButtons.current.add(e.button);
            push({ t: 'down', ...p, b: e.button });
          }}
          onPointerUp={(e) => {
            if (!control || !heldButtons.current.has(e.button)) return;
            const p = toFrame(e.clientX, e.clientY) ?? { x: 0, y: 0 };
            heldButtons.current.delete(e.button);
            push({ t: 'up', ...p, b: e.button });
          }}
          onWheel={(e) => {
            if (!control || e.deltaY === 0) return;
            const dy = Math.max(-5, Math.min(5, Math.round(e.deltaY / 100) || Math.sign(e.deltaY)));
            push({ t: 'wheel', dy });
          }}
        />
        {phase.kind === 'connecting' && !shownError && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-white/80">
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t('screen.connecting')}
            </div>
          </div>
        )}
        {shownError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-white">
            <VideoOff className="h-6 w-6 text-red-400" />
            <span>{shownError}</span>
            <button
              type="button"
              onClick={() => setAttempt((a) => a + 1)}
              className="mt-1 inline-flex items-center gap-1 rounded-md bg-white/15 px-3 py-1 text-xs hover:bg-white/25"
            >
              <RefreshCw className="h-3 w-3" />
              {t('cameras.retry')}
            </button>
          </div>
        )}
        {recentError && (
          <div className="pointer-events-none absolute inset-x-2 bottom-12 rounded-md bg-red-950/85 px-3 py-2 text-xs text-white">
            <div className="font-medium">
              {t('screen.unstable')}: {screenErrorText(recentError.error, null)}
            </div>
            {recentError.message && (
              <div className="mt-0.5 font-mono break-all text-white/75">{recentError.message}</div>
            )}
          </div>
        )}
        {phase.kind === 'live' && (
          <span className="pointer-events-none absolute top-2 left-2 flex items-center gap-1 rounded bg-red-600/90 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
            LIVE
          </span>
        )}
        <button
          type="button"
          aria-label={t('cameras.fullscreen')}
          onClick={() => void boxRef.current?.requestFullscreen?.().catch(() => undefined)}
          className="absolute right-2 bottom-2 rounded-md bg-black/50 p-1.5 text-white opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
        >
          <Expand className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
