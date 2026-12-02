'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import {
  Clock,
  Coffee,
  Gamepad2,
  Power,
  ShoppingBag,
  User,
  Wallet,
  Wifi,
  type LucideIcon,
} from 'lucide-react';
import { formatSum } from '@/lib/money';
import { cn } from '@/lib/cn';
import { t, type TextKey } from '@/i18n';

/** Namuna ma'lumotlar (faqat ko'rinish uchun) */
const DEMO = {
  club: 'Cyber Arena',
  pc: 3,
  zone: 'VIP',
  used: '1:24:37',
  left: '2:51:10',
  balance: formatSum('4850000'),
  price: formatSum('1800000'),
  games: ['Counter-Strike 2', 'Dota 2', 'Valorant', 'PUBG', 'Fortnite', 'GTA V'],
};
const QR_DEMO_URL = 'https://t.me/clubpass_bot/app?startapp=pc_demo-token-0003';

const W = 1280;
const H = 720;

/** 1280×720 dizaynni konteyner kengligiga moslab kichraytiradi */
export function Frame({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setScale(e!.contentRect.width / W));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      className="relative w-full overflow-hidden rounded-xl shadow-lg ring-1 ring-black/10"
      style={{ aspectRatio: `${W} / ${H}` }}
    >
      <div
        className="absolute top-0 left-0 origin-top-left"
        style={{ width: W, height: H, transform: `scale(${scale})` }}
      >
        {children}
      </div>
    </div>
  );
}

export function useQr(): string | null {
  const [img, setImg] = useState<string | null>(null);
  useEffect(() => {
    void QRCode.toDataURL(QR_DEMO_URL, { margin: 1, width: 600 }).then(setImg);
  }, []);
  return img;
}

export function Qr({
  img,
  size,
  className,
}: {
  img: string | null;
  size: number;
  className?: string;
}) {
  return (
    <div className={cn('bg-white', className)} style={{ width: size, height: size }}>
      {img && <img src={img} alt="QR" className="h-full w-full [image-rendering:pixelated]" />}
    </div>
  );
}

const pcTitle = () => t('pc.title', { n: DEMO.pc });

// ─── 1. Neon ────────────────────────────────────────────────────────────────
function NeonLocked({ qr }: { qr: string | null }) {
  return (
    <div className="relative flex h-full flex-col bg-[#05060a] p-14 text-white">
      <div className="absolute inset-0 bg-[radial-gradient(40%_40%_at_50%_55%,rgba(34,211,238,0.18),transparent),radial-gradient(30%_30%_at_85%_10%,rgba(217,70,239,0.2),transparent)]" />
      <div className="relative flex items-start justify-between">
        <div>
          <div className="text-xl tracking-[0.3em] text-cyan-300/70 uppercase">{DEMO.club}</div>
          <div className="text-7xl font-black text-cyan-300 [text-shadow:0_0_24px_rgba(34,211,238,0.8)]">
            {pcTitle()}
          </div>
        </div>
        <div className="rounded-full border border-fuchsia-400/60 px-4 py-1.5 text-lg text-fuchsia-300 shadow-[0_0_18px_rgba(217,70,239,0.5)]">
          {DEMO.zone}
        </div>
      </div>
      <div className="relative flex flex-1 flex-col items-center justify-center">
        <div className="rounded-3xl p-1 shadow-[0_0_40px_rgba(34,211,238,0.7),0_0_90px_rgba(217,70,239,0.35)] [background:linear-gradient(135deg,#22d3ee,#d946ef)]">
          <Qr img={qr} size={300} className="rounded-[20px] p-4" />
        </div>
        <div className="mt-8 text-3xl font-bold">{t('pcsim.scan')}</div>
      </div>
    </div>
  );
}

function NeonUnlocked() {
  return (
    <div className="flex h-full bg-[#05060a] text-white">
      <div className="flex-1 p-12">
        <div className="text-6xl font-black text-cyan-300 [text-shadow:0_0_20px_rgba(34,211,238,0.7)]">
          {pcTitle()}
        </div>
        <div className="mt-10 grid grid-cols-3 gap-5">
          {DEMO.games.map((g, i) => (
            <div
              key={g}
              className={cn(
                'flex h-36 items-end rounded-2xl border bg-white/[0.03] p-5 text-xl font-bold',
                i % 2
                  ? 'border-fuchsia-400/50 shadow-[0_0_22px_rgba(217,70,239,0.25)]'
                  : 'border-cyan-400/50 shadow-[0_0_22px_rgba(34,211,238,0.25)]',
              )}
            >
              {g}
            </div>
          ))}
        </div>
      </div>
      <div className="m-8 ml-0 flex w-80 flex-col rounded-3xl border border-cyan-400/30 bg-white/[0.03] p-6">
        <div className="text-sm text-white/50">{t('pcsim.used')}</div>
        <div className="text-6xl font-black text-cyan-300 tabular-nums [text-shadow:0_0_20px_rgba(34,211,238,0.6)]">
          {DEMO.used}
        </div>
        <div className="mt-6 text-sm text-white/50">{t('pcsim.balance')}</div>
        <div className="text-3xl font-bold text-fuchsia-300">{DEMO.balance}</div>
        <div className="mt-2 text-white/60">{t('pcsim.left', { time: DEMO.left })}</div>
        <div className="mt-auto grid grid-cols-2 gap-3">
          <button className="rounded-xl border border-cyan-400 py-3 font-bold text-cyan-300">
            {t('pcsim.order')}
          </button>
          <button className="rounded-xl border border-fuchsia-400 py-3 font-bold text-fuchsia-300">
            {t('pcsim.exit')}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── 2. Minimal ─────────────────────────────────────────────────────────────
function MinimalLocked({ qr }: { qr: string | null }) {
  return (
    <div className="flex h-full bg-[#f6f7fb] text-slate-900">
      <div className="flex flex-1 flex-col justify-between p-16">
        <div className="text-2xl font-semibold text-slate-500">{DEMO.club}</div>
        <div>
          <div className="text-[220px] leading-none font-black tracking-tighter">
            {String(DEMO.pc).padStart(2, '0')}
          </div>
          <div className="mt-2 text-3xl font-semibold text-slate-500">{DEMO.zone}</div>
        </div>
        <div className="text-lg text-slate-500">{t('tpl.price', { price: DEMO.price })}</div>
      </div>
      <div className="flex w-[520px] flex-col items-center justify-center bg-white p-12 shadow-[-20px_0_60px_rgba(15,23,42,0.06)]">
        <Qr img={qr} size={300} />
        <div className="mt-8 text-center text-3xl leading-tight font-bold">{t('pcsim.scan')}</div>
        <div className="mt-3 text-center text-lg text-slate-500">{t('pcsim.scanHint')}</div>
      </div>
    </div>
  );
}

function MinimalUnlocked() {
  return (
    <div className="flex h-full flex-col bg-[#f6f7fb] text-slate-900">
      <div className="flex items-center gap-10 bg-white px-12 py-6 shadow-sm">
        <div className="text-3xl font-black">{pcTitle()}</div>
        <Stat label={t('pcsim.used')} value={DEMO.used} />
        <Stat label={t('pcsim.balance')} value={DEMO.balance} />
        <Stat label={t('tpl.leftLabel')} value={DEMO.left} />
        <div className="ml-auto flex gap-3">
          <button className="rounded-full bg-slate-900 px-6 py-3 font-semibold text-white">
            {t('pcsim.order')}
          </button>
          <button className="rounded-full border border-slate-300 px-6 py-3 font-semibold">
            {t('pcsim.exit')}
          </button>
        </div>
      </div>
      <div className="grid flex-1 grid-cols-3 gap-6 p-12">
        {DEMO.games.map((g, i) => (
          <div key={g} className="flex flex-col justify-between rounded-3xl bg-white p-6 shadow-sm">
            <div
              className={cn(
                'grid h-14 w-14 place-items-center rounded-2xl text-white',
                ['bg-indigo-500', 'bg-rose-500', 'bg-emerald-500'][i % 3],
              )}
            >
              <Gamepad2 className="h-7 w-7" />
            </div>
            <div className="text-2xl font-bold">{g}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-sm text-slate-500">{label}</div>
      <div className="text-2xl font-bold tabular-nums">{value}</div>
    </div>
  );
}

// ─── 3. Aurora ──────────────────────────────────────────────────────────────
const auroraBg =
  'bg-[#0b1020] [background-image:radial-gradient(45%_60%_at_10%_20%,rgba(99,102,241,0.55),transparent),radial-gradient(40%_50%_at_90%_15%,rgba(236,72,153,0.45),transparent),radial-gradient(50%_60%_at_60%_100%,rgba(20,184,166,0.45),transparent)]';

function AuroraLocked({ qr }: { qr: string | null }) {
  return (
    <div className={cn('flex h-full items-center justify-center text-white', auroraBg)}>
      <div className="flex items-center gap-14 rounded-[40px] border border-white/20 bg-white/10 p-12 backdrop-blur-2xl">
        <Qr img={qr} size={280} className="rounded-3xl p-4" />
        <div className="w-[420px]">
          <div className="text-xl text-white/70">{DEMO.club}</div>
          <div className="text-7xl font-extrabold">{pcTitle()}</div>
          <div className="mt-1 text-xl text-white/70">{DEMO.zone}</div>
          <div className="mt-10 text-3xl leading-tight font-bold">{t('pcsim.scan')}</div>
          <div className="mt-3 text-lg text-white/70">{t('pcsim.scanHint')}</div>
        </div>
      </div>
    </div>
  );
}

function AuroraUnlocked() {
  return (
    <div className={cn('flex h-full text-white', auroraBg)}>
      <div className="flex-1 p-12">
        <div className="text-xl text-white/70">{t('tpl.welcome')}</div>
        <div className="text-6xl font-extrabold">{pcTitle()}</div>
        <div className="mt-10 grid grid-cols-3 gap-5">
          {DEMO.games.map((g) => (
            <div
              key={g}
              className="flex h-36 flex-col justify-between rounded-3xl border border-white/20 bg-white/10 p-5 backdrop-blur-xl"
            >
              <Gamepad2 className="h-8 w-8 text-white/80" />
              <div className="text-xl font-bold">{g}</div>
            </div>
          ))}
        </div>
      </div>
      <div className="m-8 ml-0 flex w-80 flex-col gap-4 rounded-[32px] border border-white/20 bg-white/10 p-6 backdrop-blur-2xl">
        <div className="rounded-2xl bg-white/15 p-5">
          <div className="text-sm text-white/70">{t('pcsim.used')}</div>
          <div className="text-5xl font-extrabold tabular-nums">{DEMO.used}</div>
        </div>
        <div className="rounded-2xl bg-white/15 p-5">
          <div className="text-sm text-white/70">{t('pcsim.balance')}</div>
          <div className="text-3xl font-bold">{DEMO.balance}</div>
          <div className="mt-1 text-sm text-white/70">{t('pcsim.left', { time: DEMO.left })}</div>
        </div>
        <div className="mt-auto grid grid-cols-2 gap-3">
          <button className="rounded-2xl bg-white py-3 font-bold text-slate-900">
            {t('pcsim.order')}
          </button>
          <button className="rounded-2xl bg-rose-500 py-3 font-bold">{t('pcsim.exit')}</button>
        </div>
      </div>
    </div>
  );
}

// ─── 4. Brend ───────────────────────────────────────────────────────────────
function BrandLocked({ qr }: { qr: string | null }) {
  const steps: TextKey[] = ['tpl.step1', 'tpl.step2', 'tpl.step3'];
  return (
    <div className="flex h-full text-white">
      <div className="flex w-[500px] flex-col justify-between bg-linear-to-br from-[#4f5bff] to-violet-700 p-14">
        <div className="flex items-center gap-3 text-2xl font-extrabold">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-white/20">
            <Gamepad2 className="h-7 w-7" />
          </div>
          {DEMO.club}
        </div>
        <div className="flex flex-col gap-6">
          {steps.map((k, i) => (
            <div key={k} className="flex items-center gap-5">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-white text-xl font-black text-[#4f5bff]">
                {i + 1}
              </div>
              <div className="text-2xl font-semibold">{t(k)}</div>
            </div>
          ))}
        </div>
        <div className="text-lg text-white/70">{t('tpl.price', { price: DEMO.price })}</div>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center bg-[#0c0f18]">
        <div className="text-2xl text-white/50">{DEMO.zone}</div>
        <div className="mb-8 text-8xl font-black">{pcTitle()}</div>
        <Qr img={qr} size={300} className="rounded-3xl p-4" />
      </div>
    </div>
  );
}

function BrandUnlocked() {
  const nav: [LucideIcon, string][] = [
    [Gamepad2, t('pcsim.games')],
    [Coffee, t('tpl.bar')],
    [User, t('tpl.account')],
  ];
  return (
    <div className="flex h-full bg-[#0c0f18] text-white">
      <div className="flex w-24 flex-col items-center gap-4 bg-linear-to-b from-[#4f5bff] to-violet-700 py-8">
        <div className="mb-6 grid h-12 w-12 place-items-center rounded-2xl bg-white/20 text-lg font-black">
          {DEMO.pc}
        </div>
        {nav.map(([Icon, label], i) => (
          <div
            key={label}
            className={cn(
              'flex w-20 flex-col items-center gap-1 rounded-2xl py-3 text-xs font-semibold',
              i === 0 ? 'bg-white text-[#4f5bff]' : 'text-white/80',
            )}
          >
            <Icon className="h-6 w-6" />
            {label}
          </div>
        ))}
        <Power className="mt-auto h-7 w-7 text-white/80" />
      </div>
      <div className="flex flex-1 flex-col">
        <div className="grid flex-1 grid-cols-3 grid-rows-2 gap-5 p-10">
          {DEMO.games.map((g, i) => (
            <div
              key={g}
              className={cn(
                'flex items-end rounded-3xl bg-linear-to-br p-6 text-2xl font-bold',
                [
                  'from-indigo-500 to-violet-700',
                  'from-rose-500 to-orange-600',
                  'from-emerald-500 to-teal-700',
                  'from-sky-500 to-blue-700',
                  'from-fuchsia-500 to-pink-700',
                  'from-amber-500 to-red-600',
                ][i],
              )}
            >
              {g}
            </div>
          ))}
        </div>
        <div className="flex items-center gap-10 border-t border-white/10 px-10 py-5 text-lg">
          <span className="flex items-center gap-2">
            <Clock className="h-5 w-5 text-[#8b93ff]" />
            {DEMO.used}
          </span>
          <span className="flex items-center gap-2">
            <Wallet className="h-5 w-5 text-[#8b93ff]" />
            {DEMO.balance}
          </span>
          <span className="text-white/60">{t('pcsim.left', { time: DEMO.left })}</span>
          <span className="ml-auto flex items-center gap-2 rounded-full bg-[#4f5bff] px-5 py-2 font-semibold">
            <ShoppingBag className="h-5 w-5" />
            {t('pcsim.order')}
          </span>
        </div>
      </div>
    </div>
  );
}

// ─── 5. Esport HUD ──────────────────────────────────────────────────────────
const hudBg =
  'bg-[#0d0d10] [background-image:linear-gradient(rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.035)_1px,transparent_1px)] [background-size:40px_40px]';
const cut =
  '[clip-path:polygon(16px_0,100%_0,100%_calc(100%-16px),calc(100%-16px)_100%,0_100%,0_16px)]';

function HudBar() {
  return (
    <div className="flex items-center gap-6 border-b border-orange-500/30 bg-black/40 px-10 py-4 font-mono text-lg tracking-widest uppercase">
      <span className="font-bold text-orange-400">{DEMO.club}</span>
      <span className="text-white/40">/</span>
      <span>PC-{String(DEMO.pc).padStart(2, '0')}</span>
      <span className="text-white/40">/</span>
      <span>{DEMO.zone}</span>
      <span className="ml-auto flex items-center gap-2 text-emerald-400">
        <Wifi className="h-5 w-5" />
        {t('tpl.online')}
      </span>
    </div>
  );
}

function HudLocked({ qr }: { qr: string | null }) {
  return (
    <div className={cn('flex h-full flex-col text-white', hudBg)}>
      <HudBar />
      <div className="flex flex-1 items-center justify-center gap-20">
        <div className="relative p-6">
          {[
            'top-0 left-0 border-t-4 border-l-4',
            'top-0 right-0 border-t-4 border-r-4',
            'bottom-0 left-0 border-b-4 border-l-4',
            'right-0 bottom-0 border-r-4 border-b-4',
          ].map((c) => (
            <span key={c} className={cn('absolute h-12 w-12 border-orange-500', c)} />
          ))}
          <Qr img={qr} size={300} className="p-3" />
        </div>
        <div className="w-[460px]">
          <div className="font-mono text-xl tracking-[0.3em] text-orange-400 uppercase">
            {t('tpl.locked')}
          </div>
          <div className="mt-3 text-5xl leading-tight font-black uppercase">{t('pcsim.scan')}</div>
          <div className="mt-4 text-xl text-white/60">{t('pcsim.scanHint')}</div>
        </div>
      </div>
    </div>
  );
}

function HudUnlocked() {
  return (
    <div className={cn('flex h-full flex-col text-white', hudBg)}>
      <HudBar />
      <div className="flex gap-5 px-10 pt-8">
        {[
          [t('pcsim.used'), DEMO.used],
          [t('pcsim.balance'), DEMO.balance],
          [t('tpl.leftLabel'), DEMO.left],
        ].map(([label, value]) => (
          <div key={label} className={cn('flex-1 bg-white/[0.06] px-6 py-4', cut)}>
            <div className="font-mono text-sm tracking-widest text-orange-400 uppercase">
              {label}
            </div>
            <div className="font-mono text-4xl font-bold tabular-nums">{value}</div>
          </div>
        ))}
      </div>
      <div className="grid flex-1 grid-cols-3 gap-5 px-10 py-8">
        {DEMO.games.map((g, i) => (
          <div
            key={g}
            className={cn(
              'flex items-end p-6 text-2xl font-black uppercase',
              cut,
              i === 0 ? 'bg-orange-500 text-black' : 'bg-white/[0.07]',
            )}
          >
            {g}
          </div>
        ))}
      </div>
      <div className="flex gap-4 px-10 pb-8">
        <div className={cn('bg-orange-500 px-8 py-3 font-black text-black uppercase', cut)}>
          {t('pcsim.order')}
        </div>
        <div className={cn('bg-white/10 px-8 py-3 font-black uppercase', cut)}>
          {t('pcsim.exit')}
        </div>
      </div>
    </div>
  );
}

// ─── Galereya ───────────────────────────────────────────────────────────────
const TEMPLATES: {
  n: 1 | 2 | 3 | 4 | 5;
  Locked: (p: { qr: string | null }) => ReactNode;
  Unlocked: () => ReactNode;
}[] = [
  { n: 1, Locked: NeonLocked, Unlocked: NeonUnlocked },
  { n: 2, Locked: MinimalLocked, Unlocked: MinimalUnlocked },
  { n: 3, Locked: AuroraLocked, Unlocked: AuroraUnlocked },
  { n: 4, Locked: BrandLocked, Unlocked: BrandUnlocked },
  { n: 5, Locked: HudLocked, Unlocked: HudUnlocked },
];

export function Templates() {
  const qr = useQr();
  return (
    <main className="min-h-screen px-4 py-8 lg:px-8 2xl:px-10">
      <h1 className="text-3xl font-extrabold">{t('tpl.title')}</h1>
      <p className="text-muted-foreground mt-1">{t('tpl.subtitle')}</p>
      <div className="mt-8 flex flex-col gap-12">
        {TEMPLATES.map(({ n, Locked, Unlocked }) => (
          <section key={n}>
            <div className="mb-4 flex items-baseline gap-3">
              <span className="from-primary grid h-9 w-9 place-items-center rounded-xl bg-linear-to-br to-violet-500 font-black text-white">
                {n}
              </span>
              <h2 className="text-2xl font-extrabold">{t(`tpl.${n}.name`)}</h2>
              <span className="text-muted-foreground">{t(`tpl.${n}.desc`)}</span>
            </div>
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
              <div>
                <div className="text-muted-foreground mb-2 text-sm font-bold tracking-wider uppercase">
                  {t('tpl.locked')}
                </div>
                <Frame>
                  <Locked qr={qr} />
                </Frame>
              </div>
              <div>
                <div className="text-muted-foreground mb-2 text-sm font-bold tracking-wider uppercase">
                  {t('tpl.unlocked')}
                </div>
                <Frame>
                  <Unlocked />
                </Frame>
              </div>
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
