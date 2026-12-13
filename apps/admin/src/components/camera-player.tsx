'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Expand, Loader2, RefreshCw, VideoOff } from 'lucide-react';
import {
  CAMERA_KEEPALIVE_SEC,
  type CameraErrorCode,
  type CameraView,
  type CameraWatchResult,
} from '@clubpass/shared';
import { api, ApiError } from '@/lib/api';
import { useClub } from '@/lib/club';
import { cn } from '@/lib/cn';
import { t, type TextKey } from '@/i18n';

/** Relay oqimni media serverga chiqarguncha WHEP 404 qaytaradi — shuncha kutamiz */
const WAIT_STREAM_MS = 45_000;
const RETRY_MS = 1_500;

type Phase =
  | { kind: 'connecting'; relay?: number }
  | { kind: 'live' }
  | {
      kind: 'error';
      code: CameraErrorCode | 'MEDIA_DISABLED' | 'WEBRTC' | 'NO_STREAM';
      message?: string;
    };

export function cameraErrorText(code: string, message?: string | null): string {
  const key = ('cameras.err.' + code) as TextKey;
  const text = t(key);
  return text === key ? message || code : text;
}

/** Non-trickle WHEP: ICE nomzodlari to'planguncha kutiladi (≤ 2 s), keyin bitta POST. */
function waitIce(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener('icegatheringstatechange', check);
      clearTimeout(timer);
      resolve();
    };
    const check = () => pc.iceGatheringState === 'complete' && done();
    const timer = setTimeout(done, 2000);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

export class WhepError extends Error {
  constructor(readonly status: number) {
    super('WHEP ' + status);
  }
}

export async function whep(
  url: string,
  token: string,
  video: HTMLVideoElement,
): Promise<RTCPeerConnection> {
  const pc = new RTCPeerConnection();
  try {
    pc.addTransceiver('video', { direction: 'recvonly' });
    pc.ontrack = (e) => {
      video.srcObject = e.streams[0] ?? new MediaStream([e.track]);
      void video.play().catch(() => undefined);
    };
    await pc.setLocalDescription(await pc.createOffer());
    await waitIce(pc);
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/sdp',
        Authorization: 'Basic ' + btoa('viewer:' + token),
      },
      body: pc.localDescription!.sdp,
    });
    if (!res.ok) throw new WhepError(res.status);
    await pc.setRemoteDescription({ type: 'answer', sdp: await res.text() });
    return pc;
  } catch (e) {
    pc.close();
    throw e;
  }
}

/**
 * Kamera jonli ko'rinishi: `watch` (relay oqimni boshlaydi) → WHEP (WebRTC) → har 20 s `keepalive`.
 * Oqim hali chiqmagan bo'lsa (404) qayta urinadi; uzilsa o'zi qayta ulanadi; sahifa yashirilsa to'xtaydi.
 */
export function CameraPlayer({
  camera,
  status,
  className,
  large,
}: {
  camera: CameraView;
  /** WS `camera.status` (agent xatosi) */
  status?: { state: string; error: CameraErrorCode | null; message: string | null; at: number };
  className?: string;
  large?: boolean;
}) {
  const { base } = useClub();
  const videoRef = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'connecting' });
  const [attempt, setAttempt] = useState(0);
  const [visible, setVisible] = useState(true);
  const retry = useCallback(() => setAttempt((a) => a + 1), []);

  useEffect(() => {
    const on = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  useEffect(() => {
    if (!visible || !camera.enabled) return;
    const video = videoRef.current;
    if (!video) return;
    let cancelled = false;
    let pc: RTCPeerConnection | null = null;
    let keepalive: ReturnType<typeof setInterval> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const sleep = (ms: number) => new Promise((r) => (retryTimer = setTimeout(r, ms)));

    const run = async () => {
      setPhase({ kind: 'connecting' });
      let w: CameraWatchResult;
      try {
        w = await api<CameraWatchResult>(`${base}/cameras/${camera.id}/watch`, { method: 'POST' });
      } catch (e) {
        if (cancelled) return;
        const code = e instanceof ApiError ? e.code : undefined;
        setPhase({
          kind: 'error',
          code: (code as CameraErrorCode | undefined) ?? 'ERROR',
          message: e instanceof Error ? e.message : String(e),
        });
        return;
      }
      if (cancelled) return;
      setPhase({ kind: 'connecting', relay: w.relayPcNumber });
      keepalive = setInterval(() => {
        void api(`${base}/cameras/${camera.id}/keepalive`, { method: 'POST' }).catch(
          () => undefined,
        );
      }, CAMERA_KEEPALIVE_SEC * 1000);

      const deadline = Date.now() + WAIT_STREAM_MS;
      while (!cancelled) {
        try {
          pc = await whep(w.whepUrl, w.token, video);
          break;
        } catch (e) {
          if (cancelled) return;
          // 404 — relay hali uzatmayapti; 401 — token eskirdi (qaytadan watch)
          if (e instanceof WhepError && e.status === 401) return void retryLater(1000);
          if (Date.now() > deadline) {
            setPhase({ kind: 'error', code: e instanceof WhepError ? 'NO_STREAM' : 'WEBRTC' });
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
      // Kadr kelsa — jonli (ba'zi brauzerlarda connectionState kechikadi)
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
  }, [base, camera.id, camera.enabled, attempt, visible]);

  // Agent xatosi (parol, yo'l, ...) — ulanish kutilayotgan bo'lsa darhol ko'rsatiladi
  const agentError =
    status?.state === 'error' && phase.kind !== 'live' && status.error ? status : null;
  const shown: Phase = agentError
    ? { kind: 'error', code: agentError.error!, message: agentError.message ?? undefined }
    : phase;

  return (
    <div
      ref={boxRef}
      className={cn(
        'group relative overflow-hidden rounded-lg bg-black',
        large ? 'aspect-video w-full' : 'aspect-video',
        className,
      )}
    >
      <video
        ref={videoRef}
        muted
        playsInline
        autoPlay
        className={cn('h-full w-full object-contain', shown.kind !== 'live' && 'opacity-30')}
      />
      {shown.kind === 'connecting' && (
        <div className="absolute inset-0 grid place-items-center text-sm text-white/80">
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            {shown.relay ? t('cameras.connectingVia', { n: shown.relay }) : t('cameras.connecting')}
          </div>
        </div>
      )}
      {shown.kind === 'error' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-white">
          <VideoOff className="h-6 w-6 text-red-400" />
          <span>{cameraErrorText(shown.code, shown.message)}</span>
          <button
            type="button"
            onClick={retry}
            className="mt-1 inline-flex items-center gap-1 rounded-md bg-white/15 px-3 py-1 text-xs hover:bg-white/25"
          >
            <RefreshCw className="h-3 w-3" />
            {t('cameras.retry')}
          </button>
        </div>
      )}
      {shown.kind === 'live' && (
        <span className="absolute top-2 left-2 flex items-center gap-1 rounded bg-red-600/90 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white">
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
  );
}
