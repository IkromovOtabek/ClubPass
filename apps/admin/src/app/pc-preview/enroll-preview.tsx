'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { ENROLL_POLL_SEC, type AgentEnrollState, type DeviceInfo } from '@clubpass/shared';
import { t } from '@/i18n';
import { useQrImage } from './pc-preview';

const STORE_KEY = 'clubpass.pcsim.device';

interface SimDevice {
  deviceId: string;
  deviceSecret: string;
  info: DeviceInfo;
}

let cached: SimDevice | null = null;
const noopSubscribe = () => () => {};
/** Faqat brauzerda (server chizishida null — hydration mos kelishi uchun) */
const getDevice = () => (cached ??= simDevice());

/** Har tab — alohida "kompyuter" (sessionStorage) */
function simDevice(): SimDevice {
  try {
    const saved = sessionStorage.getItem(STORE_KEY);
    if (saved) return JSON.parse(saved) as SimDevice;
  } catch {
    // yangi qurilma
  }
  const hex = (n: number) =>
    Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0'));
  const mac = ['02', ...hex(5)].join(':').toUpperCase();
  const device: SimDevice = {
    deviceId: crypto.randomUUID(),
    deviceSecret: hex(32).join(''),
    info: {
      hostname: 'DESKTOP-' + hex(3).join('').toUpperCase(),
      macAddress: mac,
      localIp: '192.168.1.' + (20 + (crypto.getRandomValues(new Uint8Array(1))[0]! % 200)),
      connectionType: 'ETHERNET',
      linkSpeedMbps: 1000,
      osVersion: 'Windows 11 Pro (brauzer simulyatsiyasi)',
      cpu: 'Intel Core i5-12400F',
      ramGb: 16,
      gpu: 'NVIDIA GeForce RTX 3060',
      diskGb: 476.9,
      agentVersion: 'preview',
    },
  };
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(device));
  } catch {
    // ahamiyatsiz
  }
  return device;
}

async function post(path: string, body: unknown): Promise<AgentEnrollState> {
  const res = await fetch('/api' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as { message?: unknown } | null;
  if (!res.ok) {
    const err = new Error(String(data?.message ?? res.statusText)) as Error & { status: number };
    err.status = res.status;
    throw err;
  }
  return data as AgentEnrollState;
}

/**
 * Dev: agent o'rnatilgan, lekin hali ulanmagan kompyuter ekrani.
 * `/pc-preview?enroll=1` — ekranda kod; `&token=cpe_...` — token bilan (admin tasdig'ini kutadi).
 * Tasdiqlangach olingan kalit bilan oddiy ekranga o'tadi.
 */
export function EnrollPreview({ token }: { token: string | null }) {
  const router = useRouter();
  const device = useSyncExternalStore(noopSubscribe, getDevice, () => null);
  const [state, setState] = useState<AgentEnrollState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!device) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    let enrolled = false;
    const tick = async () => {
      try {
        const s = enrolled
          ? await post('/agent/enroll/status', {
              deviceId: device.deviceId,
              deviceSecret: device.deviceSecret,
            })
          : await post('/agent/enroll', { ...device, enrollToken: token ?? undefined });
        enrolled = true;
        if (stop) return;
        setState(s);
        setError(null);
        if (s.status === 'APPROVED' && s.agentKey) {
          router.replace('/pc-preview?key=' + encodeURIComponent(s.agentKey));
          return;
        }
      } catch (e) {
        if ((e as { status?: number }).status === 404) enrolled = false;
        if (!stop) setError((e as Error).message);
      }
      if (!stop) timer = setTimeout(() => void tick(), ENROLL_POLL_SEC * 1000);
    };
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [device, token, router]);

  const code = state?.status === 'UNCLAIMED' ? state.claimCode : null;
  const qr = useQrImage(code ?? undefined);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-[#070712] p-8 text-white">
      <div className="text-sm tracking-[0.3em] text-violet-300/80 uppercase">ClubPass</div>
      {code && (
        <>
          <h1 className="text-3xl font-extrabold">{t('pcsim.enroll.title')}</h1>
          <div className="font-mono text-6xl font-black tracking-[0.25em] text-cyan-300">
            {code.slice(0, 4)} {code.slice(4)}
          </div>
          {qr && (
            <img src={qr} alt={code} className="h-40 w-40 rounded-xl bg-white p-2" />
          )}
          <p className="max-w-md text-center text-white/70">{t('pcsim.enroll.codeHint')}</p>
          {state?.claimExpiresAt && (
            <p className="text-xs text-white/40">
              {t('pcsim.enroll.until', {
                at: new Date(state.claimExpiresAt).toLocaleTimeString().slice(0, 5),
              })}
            </p>
          )}
        </>
      )}
      {state?.status === 'PENDING' && (
        <>
          <h1 className="text-3xl font-extrabold">{t('pcsim.enroll.sent')}</h1>
          <p className="text-white/70">
            {t('pcsim.enroll.wait', { club: state.clubName ?? '' })}
          </p>
        </>
      )}
      {state?.status === 'REJECTED' && (
        <h1 className="text-3xl font-extrabold text-rose-300">{t('pcsim.enroll.rejected')}</h1>
      )}
      {!state && !error && <p className="text-white/60">{t('common.loading')}</p>}
      {error && <p className="text-rose-300">{error}</p>}
      {device && (
        <div className="mt-6 font-mono text-xs text-white/40">
          {device.info.hostname} · {device.info.macAddress} · {device.info.localIp}
        </div>
      )}
    </div>
  );
}
