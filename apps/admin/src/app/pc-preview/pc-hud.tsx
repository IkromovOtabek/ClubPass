'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  CalendarDays,
  Headphones,
  Keyboard,
  Mic,
  MicOff,
  Mouse,
  Monitor,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { announce } from '@/lib/speech';
import { LanguageSwitch } from '@/components/locale';
import { t } from '@/i18n';
import type { AgentSession } from './use-agent';

// ─── Qolgan vaqt va ovozli ogohlantirish ────────────────────────────────────

/**
 * Qolgan vaqt (soniya). Hamyon: to'langan daqiqaning qoldig'i + balans yetadigan daqiqalar.
 * Naqd: kelishilgan daqiqalar tugaguncha; "Chiqquncha" — null (cheksiz).
 */
export function secondsLeft(s: AgentSession, now: number): number | null {
  if (s.payMode === 'CASH') {
    if (!s.prepaidMinutes) return null;
    return Math.max(0, (s.startedAt + s.prepaidMinutes * 60_000 - now) / 1000);
  }
  const per = BigInt(s.pricePerMinute);
  const minutes = per > 0n ? Number(BigInt(s.balance) / per) : 0;
  return Math.max(0, (s.paidUntil - now) / 1000 + minutes * 60);
}

/** Qolgan vaqt 30, 20, 10 daqiqadan o'tganda — ovoz va ekranda ogohlantirish */
export const WARN_MINUTES = [30, 20, 10] as const;

export function useTimeWarnings(
  session: AgentSession | undefined,
  now: number,
  sound: { on: boolean; volume: number },
): number | null {
  const prev = useRef<{ id: string; left: number } | null>(null);
  const [alert, setAlert] = useState<{ m: number; until: number } | null>(null);

  useEffect(() => {
    if (!session) {
      prev.current = null;
      return;
    }
    const left = secondsLeft(session, now);
    if (left === null) return;
    const p = prev.current;
    prev.current = { id: session.id, left };
    // Birinchi kuzatuvda (sessiya boshlanganda) o'tib ketgan chegaralar e'lon qilinmaydi
    if (!p || p.id !== session.id) return;
    const crossed = WARN_MINUTES.find((m) => p.left > m * 60 && left <= m * 60);
    if (crossed === undefined) return;
    const text = t(session.payMode === 'CASH' ? 'pcsim.voiceCash' : 'pcsim.voiceWallet', {
      m: crossed,
    });
    if (sound.on) announce(text, { volume: sound.volume / 100 });
    setAlert({ m: crossed, until: now + 12_000 });
  }, [session, now, sound.on, sound.volume]);

  return alert && now < alert.until ? alert.m : null;
}

// ─── Chap tepa: sana, soat, internet tezligi ────────────────────────────────

interface NetStats {
  ping: number | null;
  mbps: number | null;
  online: boolean;
}

/** API'gacha ping (3 marta o'rtacha) va 512 KB yuklab olish tezligi — har 30 soniyada */
function useNetStats(): NetStats {
  const [stats, setStats] = useState<NetStats>({ ping: null, mbps: null, online: true });
  useEffect(() => {
    let stop = false;
    const measure = async () => {
      try {
        const pings: number[] = [];
        for (let i = 0; i < 3; i++) {
          const t0 = performance.now();
          await fetch('/api/health', { cache: 'no-store' });
          pings.push(performance.now() - t0);
        }
        const t0 = performance.now();
        const buf = await (
          await fetch('/api/agent/speedtest', { cache: 'no-store' })
        ).arrayBuffer();
        const sec = (performance.now() - t0) / 1000;
        if (!stop) {
          setStats({
            ping: Math.round(pings.reduce((a, b) => a + b, 0) / pings.length),
            mbps: Math.round(((buf.byteLength * 8) / sec / 1e6) * 10) / 10,
            online: true,
          });
        }
      } catch {
        if (!stop) setStats({ ping: null, mbps: null, online: false });
      }
    };
    void measure();
    const id = setInterval(() => void measure(), 30_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, []);
  return stats;
}

export function TopLeftHud({ now }: { now: number }) {
  const net = useNetStats();
  const d = new Date(now);
  // Brauzerlarda o'zbek sana formati har doim bo'lmaydi — nomlar i18n'dan
  const date = t('date.long', {
    day: d.getDate(),
    month: t('date.months').split(',')[d.getMonth()] ?? '',
    weekday: t('date.weekdays').split(',')[d.getDay()] ?? '',
  });
  const time =
    String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  const good = net.online && (net.ping ?? 999) < 60;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <LanguageSwitch tone="dark" className="text-sm" />
      <Chip>
        <CalendarDays className="h-4 w-4 text-cyan-300" />
        <span className="tabular font-bold">{time}</span>
        <span className="text-white/60">{date}</span>
      </Chip>
      <Chip className={net.online ? '' : 'border-rose-400/50 text-rose-300'}>
        {net.online ? (
          <Wifi className={cn('h-4 w-4', good ? 'text-emerald-300' : 'text-amber-300')} />
        ) : (
          <WifiOff className="h-4 w-4" />
        )}
        {net.online ? (
          <>
            <span className="tabular font-bold">
              {net.mbps === null ? '…' : t('pcsim.mbps', { v: net.mbps })}
            </span>
            <span className="tabular text-white/60">
              {net.ping === null ? '' : t('pcsim.ping', { ms: net.ping })}
            </span>
          </>
        ) : (
          t('pcsim.noInternet')
        )}
      </Chip>
    </div>
  );
}

function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'flex items-center gap-2 rounded-full border border-white/15 bg-black/30 px-3.5 py-1.5 text-sm backdrop-blur',
        className,
      )}
    >
      {children}
    </div>
  );
}

// ─── O'ng tepa: tezkor sozlamalar ───────────────────────────────────────────

export interface PcSettings {
  sound: boolean;
  volume: number;
  mic: boolean;
  mouseSpeed: number;
  mouseSwap: boolean;
  doubleClick: number;
  brightness: number;
  /** Ekran chastotasi (Hz) va o'lchami — brauzer nusxasida faqat ko'rinish */
  hz: number;
  resolution: string;
  layout: 'UZ' | 'RU' | 'EN';
}

/** Brauzer nusxasidagi namunaviy monitor rejimlari (Windows'da drayver bergan ro'yxat chiqadi) */
const PREVIEW_HZ = [240, 165, 144, 120, 60];
const PREVIEW_RESOLUTIONS = ['2560×1440', '1920×1080', '1600×900', '1280×720'];

export const DEFAULT_SETTINGS: PcSettings = {
  sound: true,
  volume: 70,
  mic: true,
  mouseSpeed: 10,
  mouseSwap: false,
  doubleClick: 5,
  brightness: 80,
  hz: 144,
  resolution: '1920×1080',
  layout: 'UZ',
};

type Pop = 'sound' | 'mouse' | 'display' | 'gpu' | null;

/**
 * Quloqchin, mikrofon, sichqoncha, ekran (yorqinlik, Hz, o'lcham) va klaviatura tili. Brauzer nusxasida holat shu
 * ekranda saqlanadi; Windows agentida tegishli tizim sozlamasiga qo'llanadi.
 */
export function SettingsBar({
  value,
  onChange,
}: {
  value: PcSettings;
  onChange: (v: PcSettings) => void;
}) {
  const [pop, setPop] = useState<Pop>(null);
  const set = (p: Partial<PcSettings>) => onChange({ ...value, ...p });
  const toggle = (p: Pop) => setPop((v) => (v === p ? null : p));
  const layouts: PcSettings['layout'][] = ['UZ', 'RU', 'EN'];

  return (
    <div className="relative border-b border-white/10 px-3 py-2">
      <div className="grid grid-cols-5 gap-1.5">
        <SetButton
          active={value.sound}
          open={pop === 'sound'}
          label={t('pcsim.set.sound')}
          onClick={() => toggle('sound')}
        >
          {value.sound ? <Headphones className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
        </SetButton>
        <SetButton
          active={value.mic}
          label={t('pcsim.set.mic')}
          onClick={() => set({ mic: !value.mic })}
        >
          {value.mic ? <Mic className="h-5 w-5" /> : <MicOff className="h-5 w-5" />}
        </SetButton>
        <SetButton
          active
          open={pop === 'mouse'}
          label={t('pcsim.set.mouse')}
          onClick={() => toggle('mouse')}
        >
          <Mouse className="h-5 w-5" />
        </SetButton>
        <SetButton
          active
          open={pop === 'display'}
          label={t('pcsim.set.display')}
          onClick={() => toggle('display')}
        >
          <Monitor className="h-5 w-5" />
        </SetButton>
        <SetButton
          active
          label={t('pcsim.set.layout')}
          onClick={() =>
            set({ layout: layouts[(layouts.indexOf(value.layout) + 1) % layouts.length]! })
          }
        >
          <span className="flex items-center gap-1">
            <Keyboard className="h-4 w-4" />
            <span className="text-xs font-black">{value.layout}</span>
          </span>
        </SetButton>
      </div>
      {/* NVIDIA / AMD — Windows agentidagidek alohida qatorda */}
      <div className="mt-1.5 flex gap-1.5">
        {(
          [
            ['NVIDIA', 'border-[#76B900] bg-[#76B900]/15 text-[#76B900] hover:bg-[#76B900]/25'],
            ['AMD', 'border-[#ED1C24] bg-[#ED1C24]/15 text-[#ED1C24] hover:bg-[#ED1C24]/25'],
          ] as const
        ).map(([name, cls]) => (
          <button
            key={name}
            type="button"
            title={t('pcsim.set.gpu')}
            aria-label={`${name} — ${t('pcsim.set.gpu')}`}
            onClick={() => toggle('gpu')}
            className={cn('rounded-lg border px-2.5 py-1 text-[11px] font-black', cls)}
          >
            {name}
          </button>
        ))}
      </div>

      {pop && (
        <div className="absolute inset-x-3 top-full z-20 mt-1 flex flex-col gap-3 rounded-xl border border-cyan-400/30 bg-[#0b0e18] p-4 shadow-[0_10px_40px_rgba(0,0,0,0.6)]">
          {pop === 'sound' && (
            <>
              <Toggle
                label={t('pcsim.set.soundOn')}
                checked={value.sound}
                onChange={(v) => set({ sound: v })}
              />
              <Slider
                label={t('pcsim.set.volume')}
                value={value.volume}
                min={0}
                max={100}
                onChange={(v) => set({ volume: v })}
                suffix="%"
              />
            </>
          )}
          {pop === 'mouse' && (
            <>
              <Slider
                label={t('pcsim.set.mouseSpeed')}
                value={value.mouseSpeed}
                min={1}
                max={20}
                onChange={(v) => set({ mouseSpeed: v })}
              />
              <Slider
                label={t('pcsim.set.doubleClick')}
                value={value.doubleClick}
                min={1}
                max={10}
                onChange={(v) => set({ doubleClick: v })}
              />
              <Toggle
                label={t('pcsim.set.mouseSwap')}
                checked={value.mouseSwap}
                onChange={(v) => set({ mouseSwap: v })}
              />
            </>
          )}
          {pop === 'gpu' && <p className="text-sm text-white/70">{t('pcsim.set.gpuHint')}</p>}
          {pop === 'display' && (
            <>
              <Slider
                label={t('pcsim.set.brightness')}
                value={value.brightness}
                min={10}
                max={100}
                onChange={(v) => set({ brightness: v })}
                suffix="%"
              />
              <Chips
                label={t('pcsim.set.refreshRate')}
                options={PREVIEW_HZ.map((hz) => ({ key: String(hz), text: `${hz} Hz` }))}
                active={String(value.hz)}
                onPick={(k) => set({ hz: Number(k) })}
              />
              <Chips
                label={t('pcsim.set.resolution')}
                options={PREVIEW_RESOLUTIONS.map((r) => ({ key: r, text: r }))}
                active={value.resolution}
                onPick={(k) => set({ resolution: k })}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Chips({
  label,
  options,
  active,
  onPick,
}: {
  label: string;
  options: { key: string; text: string }[];
  active: string;
  onPick: (key: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button
            key={o.key}
            type="button"
            aria-pressed={o.key === active}
            onClick={() => onPick(o.key)}
            className={cn(
              'rounded-lg border px-2.5 py-1 text-xs font-semibold tabular-nums transition-colors',
              o.key === active
                ? 'border-cyan-300 bg-cyan-300/15 text-cyan-200'
                : 'border-white/15 text-white/80 hover:bg-white/5',
            )}
          >
            {o.text}
          </button>
        ))}
      </div>
    </div>
  );
}

function SetButton({
  active,
  open,
  label,
  onClick,
  children,
}: {
  active: boolean;
  open?: boolean;
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={cn(
        'grid h-10 place-items-center rounded-lg border transition-colors',
        open
          ? 'border-cyan-300 bg-cyan-300 text-black'
          : active
            ? 'border-cyan-400/40 text-cyan-200 hover:bg-cyan-400/10'
            : 'border-rose-400/40 text-rose-300 hover:bg-rose-400/10',
      )}
    >
      {children}
    </button>
  );
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative h-6 w-11 rounded-full transition-colors',
          checked ? 'bg-cyan-400' : 'bg-white/15',
        )}
      >
        <span
          className={cn(
            'absolute top-0.5 h-5 w-5 rounded-full bg-white transition-transform',
            checked ? 'translate-x-5' : 'translate-x-0.5',
          )}
        />
      </button>
    </label>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  suffix = '',
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  suffix?: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="flex justify-between">
        <span>{label}</span>
        <span className="tabular font-bold text-cyan-300">
          {value}
          {suffix}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="accent-cyan-400"
      />
    </label>
  );
}
