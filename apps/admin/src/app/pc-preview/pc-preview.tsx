'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useSearchParams } from 'next/navigation';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  BellRing,
  KeyRound,
  MessageCircle,
  Send,
  Banknote,
  Clock,
  Gamepad2,
  ListChecks,
  Minus,
  Play,
  Plus,
  Power,
  ShoppingBag,
  Smartphone,
  Wallet,
  Wifi,
  WifiOff,
  Wrench,
} from 'lucide-react';
import { formatElapsed, formatSum } from '@/lib/money';
import { pcBackgroundStyle } from '@/lib/pc-backgrounds';
import { assetSrc } from '@/lib/assets';
import { cn } from '@/lib/cn';
import { t, tMaybe } from '@/i18n';
import { EnrollPreview } from './enroll-preview';
import { WS_URL, useAgent, type AgentSession, type AgentView, type FaultSim } from './use-agent';
import {
  DEFAULT_SETTINGS,
  SettingsBar,
  TopLeftHud,
  secondsLeft,
  useTimeWarnings,
  type PcSettings,
} from './pc-hud';

const MINIAPP_URL = process.env.NEXT_PUBLIC_MINIAPP_URL ?? 'http://localhost:5173';
/** Ilovani yuklab olish: API telefon turiga qarab App Store / Google Play'ga yo'naltiradi */
const DOWNLOAD_URL = WS_URL + '/app/download';

const neonText = 'text-cyan-300 [text-shadow:0_0_22px_rgba(34,211,238,0.75)]';

type OrderFn = ReturnType<typeof useAgent>['order'];
type ChatFns = Pick<ReturnType<typeof useAgent>, 'chatSend' | 'chatOpen'>;

const noopSubscribe = () => () => {};

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

export function useQrImage(value: string | undefined): string | null {
  const [img, setImg] = useState<{ value: string; img: string } | null>(null);
  useEffect(() => {
    if (!value) return;
    void QRCode.toDataURL(value, { margin: 1, width: 640, errorCorrectionLevel: 'M' }).then(
      (data) => setImg({ value, img: data }),
    );
  }, [value]);
  return img && img.value === value ? img.img : null;
}

/**
 * Mijoz kompyuteri ekrani (Neon). Brauzerda haqiqiy agent protokoli bilan ishlaydi —
 * Windows agenti shu ko'rinishga moslab boriladi.
 */
export function PcPreview() {
  const params = useSearchParams();
  // Agent o'rnatilgan, lekin hali ulanmagan kompyuter (kod yoki token bilan)
  if (params.has('enroll')) return <EnrollPreview token={params.get('token')} />;
  return <PcScreen />;
}

function PcScreen() {
  const key = useSearchParams().get('key') ?? 'dev-agent-pc-3';
  const [faults, setFaults] = useState<FaultSim>({ disk: false, hot: false, mouse: false });
  const { view, requestEnd, order, codeLogin, chatSend, chatOpen } = useAgent(key, faults);
  const now = useNow() + view.clockOffset;
  const s = view.session;
  const unlocked = view.freeUnlock || (!!s && now < s.paidUntil);
  const [settings, setSettings] = useState<PcSettings>(DEFAULT_SETTINGS);
  const warn = useTimeWarnings(s, now, { on: settings.sound, volume: settings.volume });
  // Soat, sana va sessiya faqat brauzerda — serverda chizilmaydi (hydration mos kelmasligi)
  const mounted = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
  if (!mounted) return null;

  // Admin o'chirgan: qora ekran (boshqa tabdagi PC orqali WoL kelguncha)
  if (!view.powered) {
    return (
      <div className="fixed inset-0 grid place-items-center bg-black text-white/40">
        <div className="flex flex-col items-center gap-3 text-center">
          <Power className="h-12 w-12" />
          <div className="text-lg">{t('pcsim.poweredOff')}</div>
          <div className="max-w-md text-xs text-white/30">{t('pcsim.poweredOffHint')}</div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 flex flex-col overflow-hidden text-[#eef1f7]"
      style={{
        ...pcBackgroundStyle(view.background),
        filter: settings.brightness < 100 ? `brightness(${settings.brightness / 100})` : undefined,
      }}
    >
      {warn !== null && s && (
        <div className="pointer-events-none absolute top-14 left-1/2 z-30 -translate-x-1/2 rounded-2xl border border-amber-300/60 bg-black/80 px-8 py-4 text-center shadow-[0_0_40px_rgba(251,191,36,0.45)] backdrop-blur">
          <div className="text-3xl font-black text-amber-300">
            {t('pcsim.leftMinutes', { m: warn })}
          </div>
          <div className="mt-1 text-white/80">
            {s.payMode === 'CASH' ? t('pcsim.extendCash') : t('pcsim.topUpWallet')}
          </div>
        </div>
      )}
      <div className="relative z-10 flex items-center justify-center gap-4 bg-black/40 px-4 py-1 text-[11px] text-white/50">
        <span>{t('pcsim.devBar', { key })}</span>
        {!unlocked && view.qr && (
          <a
            href={`${MINIAPP_URL}/?id=900000001&name=Smoke&startapp=pc_${view.qr.token}`}
            target="_blank"
            rel="noreferrer"
            className="underline hover:text-white"
          >
            {t('pcsim.openMiniApp')}
          </a>
        )}
        {/* Dev: nosozlikni simulyatsiya qilish (admin zalida ko'rinadi) */}
        {(['disk', 'hot', 'mouse'] as const).map((f) => (
          <label key={f} className="flex cursor-pointer items-center gap-1">
            <input
              type="checkbox"
              checked={faults[f]}
              onChange={(e) => setFaults((v) => ({ ...v, [f]: e.target.checked }))}
            />
            {t(`pcsim.fault.${f}`)}
          </label>
        ))}
        {view.lastWake && (
          <span className="text-cyan-300">{t('pcsim.wolSent', { mac: view.lastWake.mac })}</span>
        )}
      </div>
      <div className="relative flex min-h-0 flex-1">
        {unlocked ? (
          <Desktop
            view={view}
            now={now}
            settings={settings}
            onSettings={setSettings}
            onEnd={requestEnd}
            onOrder={order}
            chat={{ chatSend, chatOpen }}
          />
        ) : (
          <LockScreen view={view} now={now} onCodeLogin={codeLogin} />
        )}
      </div>
    </div>
  );
}

function ConnBadge({ view }: { view: AgentView }) {
  const online = view.conn === 'online';
  const text =
    view.conn === 'connecting'
      ? t('pcsim.connecting')
      : view.conn === 'error'
        ? t('pcsim.connectError', { error: view.error ?? '' })
        : view.conn === 'offline'
          ? t('pcsim.offline')
          : t('pcsim.online');
  return (
    <div
      className={cn(
        'flex items-center gap-2 rounded-full border px-3 py-1 text-sm',
        online ? 'border-emerald-400/40 text-emerald-300' : 'border-amber-400/40 text-amber-300',
      )}
    >
      {online ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
      {text}
    </div>
  );
}

// ─── Qulf ekrani ────────────────────────────────────────────────────────────

function LockScreen({
  view,
  now,
  onCodeLogin,
}: {
  view: AgentView;
  now: number;
  onCodeLogin: (code: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [download, setDownload] = useState(false);
  const [codeMode, setCodeMode] = useState(false);
  const qrImg = useQrImage(view.qr?.url);
  const appImg = useQrImage(DOWNLOAD_URL);
  const img = download ? appImg : qrImg;

  return (
    <div className="flex flex-1 flex-col px-14 py-8">
      <TopLeftHud now={now} />
      <div className="mt-6 flex items-start justify-between gap-6">
        <div>
          <div className="text-lg tracking-[0.3em] text-cyan-300/70 uppercase">
            {view.ready?.clubName ?? 'ClubPass'}
          </div>
          <div className={cn('text-7xl font-black whitespace-nowrap', neonText)}>
            {view.ready ? t('pc.title', { n: view.ready.number }) : '—'}
          </div>
        </div>
        <div className="flex items-center gap-3">
          {view.ready && (
            <div className="rounded-full border border-fuchsia-400/60 px-4 py-1 text-fuchsia-300 shadow-[0_0_18px_rgba(217,70,239,0.45)]">
              {view.ready.zoneName}
            </div>
          )}
          <ConnBadge view={view} />
        </div>
      </div>

      <div className="flex flex-1 items-center justify-center">
        {view.maintenance || view.paused ? (
          <div className="flex flex-col items-center gap-4 text-center">
            <Wrench className="h-20 w-20 text-amber-300 drop-shadow-[0_0_20px_rgba(251,191,36,0.7)]" />
            <div className="text-5xl font-black text-amber-300">
              {t(view.maintenance ? 'pcsim.maintenanceTitle' : 'pcsim.pausedTitle')}
            </div>
            <div className="text-xl text-white/60">
              {t(view.maintenance ? 'pcsim.maintenanceText' : 'pcsim.pausedText')}
            </div>
          </div>
        ) : codeMode ? (
          <CodePad onSubmit={onCodeLogin} onBack={() => setCodeMode(false)} />
        ) : (
          <div className="flex flex-col items-center text-center">
            <div
              className={cn(
                'rounded-[28px] p-1 transition-shadow',
                download
                  ? '[background:linear-gradient(135deg,#d946ef,#f97316)] shadow-[0_0_40px_rgba(217,70,239,0.7),0_0_90px_rgba(249,115,22,0.35)]'
                  : '[background:linear-gradient(135deg,#22d3ee,#d946ef)] shadow-[0_0_40px_rgba(34,211,238,0.7),0_0_90px_rgba(217,70,239,0.35)]',
              )}
            >
              <div className="grid h-[300px] w-[300px] place-items-center rounded-3xl bg-white p-4">
                {img ? (
                  <img src={img} alt="QR" className="h-full w-full [image-rendering:pixelated]" />
                ) : (
                  <span className="px-6 text-base text-slate-500">{t('pcsim.qrWait')}</span>
                )}
              </div>
            </div>
            <div className="mt-8 text-3xl font-bold">
              {download ? t('pcsim.downloadScan') : t('pcsim.scan')}
            </div>
            <div className="mt-2 text-lg text-white/55">
              {download ? t('pcsim.downloadHint') : t('pcsim.scanHint')}
            </div>
            {view.endedReason && !download && (
              <div className="mt-5 rounded-full border border-amber-400/40 px-4 py-1.5 text-amber-300">
                {t('pcsim.ended')} · {tMaybe('sessions.reason.' + view.endedReason)}
              </div>
            )}
            <button
              type="button"
              onClick={() => setDownload((v) => !v)}
              className={cn(
                'mt-7 flex items-center gap-2.5 rounded-2xl border px-5 py-3 text-base font-semibold transition-colors',
                download
                  ? 'border-cyan-400/50 text-cyan-200 hover:bg-cyan-400/10'
                  : 'border-fuchsia-400/50 text-fuchsia-200 hover:bg-fuchsia-400/10',
              )}
            >
              {download ? <ArrowLeft className="h-5 w-5" /> : <Smartphone className="h-5 w-5" />}
              {download ? t('pcsim.backToQr') : t('pcsim.downloadApp')}
            </button>
            {!download && (
              <button
                type="button"
                onClick={() => setCodeMode(true)}
                className="mt-3 flex items-center gap-2.5 rounded-2xl border border-cyan-400/40 px-5 py-3 text-base font-semibold text-cyan-200 transition-colors hover:bg-cyan-400/10"
              >
                <KeyRound className="h-5 w-5" />
                {t('pcsim.codeLogin')}
              </button>
            )}
          </div>
        )}
      </div>
      {(view.catalog?.news?.length ?? 0) > 0 && !view.maintenance && !view.paused && (
        <div className="mt-6">
          <div className="mb-2 text-sm tracking-[0.25em] text-fuchsia-300/80 uppercase">
            {t('pcsim.news')}
          </div>
          <div className="grid grid-cols-3 gap-4">
            {view.catalog!.news!.slice(0, 3).map((n) => (
              <div
                key={n.id}
                className="overflow-hidden rounded-2xl border border-white/10 bg-white/[0.04] backdrop-blur"
              >
                {n.imageUrl && <img src={n.imageUrl} alt="" className="h-24 w-full object-cover" />}
                <div className="p-4">
                  <div className="line-clamp-1 text-lg font-bold">{n.title}</div>
                  <div className="mt-1 line-clamp-2 text-sm text-white/60">{n.body}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** 6 xonali kod kiritish (kassir bergan) */
function CodePad({
  onSubmit,
  onBack,
}: {
  onSubmit: (code: string) => Promise<{ ok: boolean; error?: string }>;
  onBack: () => void;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    const r = await onSubmit(code);
    setBusy(false);
    if (!r.ok) {
      setError(r.error ?? t('common.error'));
      setCode('');
    }
  };
  return (
    <div className="flex flex-col items-center text-center">
      <KeyRound className="h-14 w-14 text-cyan-300 drop-shadow-[0_0_18px_rgba(34,211,238,0.7)]" />
      <div className="mt-5 text-3xl font-bold">{t('pcsim.codeTitle')}</div>
      <form
        className="mt-7 flex flex-col items-center gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.length === 6 && !busy) void submit();
        }}
      >
        <input
          autoFocus
          inputMode="numeric"
          value={code}
          maxLength={6}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          className="w-[320px] rounded-2xl border border-cyan-400/50 bg-black/40 px-6 py-4 text-center font-mono text-5xl tracking-[0.4em] text-white outline-none focus:border-cyan-300 focus:shadow-[0_0_24px_rgba(34,211,238,0.5)]"
        />
        {error && <div className="text-lg text-rose-300">{error}</div>}
        <button
          type="submit"
          disabled={code.length !== 6 || busy}
          className="rounded-2xl bg-cyan-400 px-10 py-3 text-xl font-bold text-black transition-opacity disabled:opacity-40"
        >
          {t('pcsim.codeSubmit')}
        </button>
      </form>
      <button
        type="button"
        onClick={onBack}
        className="mt-6 flex items-center gap-2 text-base text-white/60 hover:text-white"
      >
        <ArrowLeft className="h-5 w-5" />
        {t('pcsim.codeBack')}
      </button>
    </div>
  );
}

// ─── Ochiq ekran ────────────────────────────────────────────────────────────

function Desktop({
  view,
  now,
  settings,
  onSettings,
  onEnd,
  onOrder,
  chat,
}: {
  view: AgentView;
  now: number;
  settings: PcSettings;
  onSettings: (v: PcSettings) => void;
  onEnd: (sessionId: string) => Promise<void>;
  onOrder: OrderFn;
  chat: ChatFns;
}) {
  const [launched, setLaunched] = useState<string | null>(null);
  // "Ochildi" yozuvi qisqa ko'rinadi — doimiy qolib, o'yin kartalari ustida turmasin
  useEffect(() => {
    if (!launched) return;
    const id = setTimeout(() => setLaunched(null), 5000);
    return () => clearTimeout(id);
  }, [launched]);
  const [filter, setFilter] = useState<string | null>(null);
  const games = useMemo(() => view.catalog?.games ?? [], [view.catalog]);
  // Guruhlar katalogdagi tartibda; guruhsizlar oxirida "Boshqa"
  const groups = useMemo(() => {
    const map = new Map<string, typeof games>();
    for (const g of games) {
      const key = g.group ?? '';
      map.set(key, [...(map.get(key) ?? []), g]);
    }
    return [...map.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : 0));
  }, [games]);
  const shown = filter === null ? groups : groups.filter(([k]) => k === filter);
  let tileIndex = 0;

  return (
    <>
      {/* O'yinlar — o'ng tepadagi panel uchun joy qoldiriladi */}
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto py-8 pr-[420px] pl-14">
        <TopLeftHud now={now} />
        <div className={cn('mt-6 text-6xl font-black', neonText)}>{t('pcsim.games')}</div>
        {groups.length > 1 && (
          <div className="mt-6 flex flex-wrap gap-2">
            {[null, ...groups.map(([k]) => k)].map((k) => (
              <button
                key={k ?? '__all'}
                type="button"
                onClick={() => setFilter(k)}
                className={cn(
                  'rounded-full border px-4 py-1.5 text-sm font-semibold transition-colors',
                  filter === k
                    ? 'border-cyan-300 bg-cyan-300 text-black shadow-[0_0_16px_rgba(34,211,238,0.6)]'
                    : 'border-white/15 text-white/70 hover:border-cyan-400/60 hover:text-white',
                )}
              >
                {k === null ? t('pcsim.allGames') : k || t('pcsim.otherGroup')}
              </button>
            ))}
          </div>
        )}
        {games.length === 0 ? (
          <div className="mt-10 text-white/50">{t('pcsim.noGames')}</div>
        ) : (
          shown.map(([group, list]) => (
            <section key={group || '__other'} className="mt-8">
              {groups.length > 1 && (
                <div className="mb-4 flex items-center gap-3">
                  <h3 className="text-xl font-black tracking-wide uppercase">
                    {group || t('pcsim.otherGroup')}
                  </h3>
                  <span className="text-sm text-white/45">{list.length}</span>
                  <div className="h-px flex-1 bg-linear-to-r from-cyan-400/40 to-transparent" />
                </div>
              )}
              <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-6">
                {list.map((g) => (
                  <GameTile
                    key={g.id}
                    name={g.name}
                    icon={assetSrc(g.iconUrl)}
                    pink={tileIndex++ % 2 === 1}
                    onOpen={() => setLaunched(g.name)}
                  />
                ))}
              </div>
            </section>
          ))
        )}
        {launched && (
          <div className="mt-8 self-start rounded-xl border border-cyan-400/40 bg-cyan-400/10 px-4 py-2 text-cyan-200">
            {t('pcsim.launched', { name: launched })}
          </div>
        )}
      </div>
      <SidePanel
        view={view}
        now={now}
        settings={settings}
        onSettings={onSettings}
        onEnd={onEnd}
        onOrder={onOrder}
        chat={chat}
      />
    </>
  );
}

/**
 * Karta rasmi (Windows agentidagi `AddCover` bilan bir xil): tik rasm kartani qoplaydi;
 * nisbati juda farq qilsa (banner, kvadrat logo) — butunligicha, atrofi xira nusxa bilan.
 */
function GameCover({ src }: { src: string }) {
  const [fit, setFit] = useState(false);
  const zoom = 'transition-transform duration-200 group-hover:scale-105';
  return (
    <>
      <img
        src={src}
        alt=""
        onLoad={(e) => {
          const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
          const ratio = h > 0 ? w / h : 0;
          setFit(ratio > 0 && (ratio < 0.55 || ratio > 1));
        }}
        className={cn(
          'absolute inset-0 h-full w-full object-cover',
          fit ? 'scale-110 opacity-60 blur-xl' : zoom,
        )}
      />
      {fit && (
        <img src={src} alt="" className={cn('absolute inset-0 h-full w-full object-contain', zoom)} />
      )}
    </>
  );
}

function GameTile({
  name,
  icon,
  pink,
  onOpen,
}: {
  name: string;
  icon?: string | null;
  pink: boolean;
  onOpen: () => void;
}) {
  return (
    <div
      className={cn(
        'group relative aspect-[4/5] overflow-hidden rounded-2xl border bg-white/[0.03] transition-all duration-200 hover:-translate-y-1',
        pink
          ? 'border-fuchsia-400/45 shadow-[0_0_22px_rgba(217,70,239,0.22)] hover:shadow-[0_0_36px_rgba(217,70,239,0.5)]'
          : 'border-cyan-400/45 shadow-[0_0_22px_rgba(34,211,238,0.22)] hover:shadow-[0_0_36px_rgba(34,211,238,0.5)]',
      )}
    >
      {icon ? (
        <GameCover src={icon} />
      ) : (
        <Gamepad2
          className={cn(
            'absolute top-[38%] left-1/2 h-20 w-20 -translate-x-1/2 -translate-y-1/2 opacity-30 transition-transform duration-200 group-hover:scale-110',
            pink ? 'text-fuchsia-300' : 'text-cyan-300',
          )}
        />
      )}
      <div className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/80 to-transparent p-4 pt-12">
        <div className="text-lg leading-tight font-bold">{name}</div>
      </div>
      {/* Sichqoncha ustiga kelganda — "Ochish" */}
      <div className="absolute inset-0 grid place-items-center bg-black/55 opacity-0 backdrop-blur-[2px] transition-opacity duration-200 group-hover:opacity-100">
        <button
          type="button"
          onClick={onOpen}
          className={cn(
            'flex items-center gap-2 rounded-xl px-6 py-3 text-base font-bold text-black transition-transform hover:scale-105',
            pink
              ? 'bg-fuchsia-400 shadow-[0_0_24px_rgba(217,70,239,0.8)]'
              : 'bg-cyan-300 shadow-[0_0_24px_rgba(34,211,238,0.8)]',
          )}
        >
          <Play className="h-5 w-5 fill-current" />
          {t('pcsim.open')}
        </button>
      </div>
    </div>
  );
}

// ─── O'ng tepa panel (namuna: PC-bang ilovalari) ────────────────────────────

type Tab = 'order' | 'orders' | 'chat';

function SidePanel({
  view,
  now,
  settings,
  onSettings,
  onEnd,
  onOrder,
  chat,
}: {
  view: AgentView;
  now: number;
  settings: PcSettings;
  onSettings: (v: PcSettings) => void;
  onEnd: (sessionId: string) => Promise<void>;
  onOrder: OrderFn;
  chat: ChatFns;
}) {
  const s = view.session;
  const [tab, setTab] = useState<Tab>('orders');
  const [called, setCalled] = useState(false);
  const mode = !s
    ? t('pcsim.freeMode')
    : s.payMode === 'CASH'
      ? t('pcsim.cashMode')
      : t('pcsim.walletMode');

  return (
    <aside className="absolute top-4 right-4 bottom-4 flex w-[380px] flex-col rounded-2xl border border-cyan-400/30 bg-[#070910]/90 shadow-[0_0_40px_rgba(34,211,238,0.15)] backdrop-blur-xl">
      {/* Tezkor sozlamalar: quloqchin, mikrofon, sichqoncha, yorqinlik, klaviatura */}
      <SettingsBar value={settings} onChange={onSettings} />
      {/* Sarlavha: joy raqami, zona, holat */}
      <div className="flex items-center gap-3 border-b border-white/10 bg-white/[0.03] px-4 py-3">
        <div className="flex flex-col items-center rounded-xl border border-cyan-400/50 px-3 py-1 shadow-[0_0_14px_rgba(34,211,238,0.35)]">
          <span className="text-[10px] tracking-widest text-cyan-300/70 uppercase">
            {t('pcsim.seat')}
          </span>
          <span className={cn('text-2xl leading-none font-black', neonText)}>
            {view.ready?.number ?? '—'}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-bold">{view.ready?.clubName}</div>
          <div className="text-sm text-white/55">{view.ready?.zoneName}</div>
        </div>
        <span
          className={cn(
            'rounded-full border px-2.5 py-0.5 text-xs font-bold',
            s?.payMode === 'CASH'
              ? 'border-amber-400/50 text-amber-300'
              : 'border-fuchsia-400/50 text-fuchsia-300',
          )}
        >
          {mode}
        </span>
      </div>

      {s && <TimeBlock s={s} now={now} />}

      {view.warningMinutes !== undefined && s && (
        <div className="mx-4 mt-3 rounded-lg border border-amber-400/40 px-3 py-2 text-sm text-amber-300">
          {t('pcsim.warning', { m: view.warningMinutes })}
        </div>
      )}

      {/* Tugmalar qatori */}
      {s && (
        <div className="grid grid-cols-5 gap-2 px-4 pt-3">
          <TabButton
            active={tab === 'order'}
            icon={ShoppingBag}
            label={t('pcsim.order')}
            onClick={() => setTab(tab === 'order' ? 'orders' : 'order')}
          />
          <TabButton
            active={tab === 'orders'}
            icon={ListChecks}
            label={t('pcsim.myOrders')}
            onClick={() => setTab('orders')}
          />
          <div className="relative">
            <TabButton
              active={tab === 'chat'}
              icon={MessageCircle}
              label={t('pcsim.chat')}
              onClick={() => {
                setTab('chat');
                void chat.chatOpen();
              }}
            />
            {view.chatUnread > 0 && tab !== 'chat' && (
              <span className="absolute -top-1.5 -right-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-rose-500 px-1 text-xs font-bold">
                {view.chatUnread}
              </span>
            )}
          </div>
          <TabButton
            danger
            icon={BellRing}
            label={called ? t('pcsim.callSentShort') : t('pcsim.call')}
            onClick={() => {
              if (called) return;
              void chat.chatSend('', true).then((r) => {
                if (!r.ok) return;
                setCalled(true);
                // Takroriy bosishdan himoya — 30 s dan keyin yana chaqirish mumkin
                setTimeout(() => setCalled(false), 30_000);
              });
            }}
          />
          <TabButton
            danger
            icon={Power}
            label={t('pcsim.exit')}
            onClick={() => {
              if (window.confirm(t('pcsim.exitConfirm'))) void onEnd(s.id);
            }}
          />
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === 'chat' ? (
          <ChatPanel view={view} onSend={chat.chatSend} />
        ) : tab === 'order' && s ? (
          <OrderForm view={view} session={s} onOrder={onOrder} onDone={() => setTab('orders')} />
        ) : (
          <MyOrders view={view} />
        )}
      </div>
    </aside>
  );
}

/** Administrator bilan suhbat: xabar yozish va "chaqirish" */
function ChatPanel({ view, onSend }: { view: AgentView; onSend: ChatFns['chatSend'] }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (body: string, isCall: boolean) => {
    setBusy(true);
    setError(null);
    const r = await onSend(body, isCall);
    setBusy(false);
    if (r.ok) setText('');
    else setError(r.error ?? t('common.error'));
  };
  return (
    <div className="flex h-full flex-col gap-3">
      <button
        type="button"
        disabled={busy}
        onClick={() => void send('', true)}
        className="flex items-center justify-center gap-2 rounded-xl border border-rose-400/50 py-2.5 font-semibold text-rose-200 transition-colors hover:bg-rose-500/10 disabled:opacity-50"
      >
        <BellRing className="h-4 w-4" />
        {t('pcsim.callAdmin')}
      </button>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
        {view.chat.length === 0 && (
          <p className="py-6 text-center text-sm text-white/45">{t('pcsim.chatEmpty')}</p>
        )}
        {view.chat.map((m) => (
          <div
            key={m.id}
            className={cn(
              'max-w-[85%] rounded-2xl px-3 py-2 text-sm',
              m.sender === 'STAFF'
                ? 'self-start bg-cyan-400/15 text-cyan-100'
                : 'self-end bg-white/10 text-white',
            )}
          >
            {m.isCall ? (m.body ? m.body : t('pcsim.callSent')) : m.body}
          </div>
        ))}
      </div>
      {error && <p className="text-sm text-rose-300">{error}</p>}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim() && !busy) void send(text.trim(), false);
        }}
      >
        <input
          value={text}
          maxLength={1000}
          placeholder={t('pcsim.chatPlaceholder')}
          onChange={(e) => setText(e.target.value)}
          className="min-w-0 flex-1 rounded-xl border border-white/15 bg-black/30 px-3 py-2 text-sm outline-none focus:border-cyan-400/60"
        />
        <button
          type="submit"
          disabled={!text.trim() || busy}
          className="rounded-xl bg-cyan-400 px-3 text-black disabled:opacity-40"
          aria-label={t('pcsim.chat')}
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}

function TimeBlock({ s, now }: { s: AgentSession; now: number }) {
  const used = Math.max(0, (now - s.startedAt) / 1000);
  const left = secondsLeft(s, now);
  const cash = s.payMode === 'CASH';
  const paid = cash ? s.prepaidAmount : null;
  return (
    <div className="grid grid-cols-2 gap-px border-b border-white/10 bg-white/10">
      <div className="bg-[#070910] px-4 py-3">
        <div className="flex items-center gap-1.5 text-xs text-white/55">
          <Clock className="h-3.5 w-3.5" />
          {t('pcsim.used')}
        </div>
        <div className={cn('tabular text-3xl font-black', neonText)}>{formatElapsed(used)}</div>
      </div>
      <div className="bg-[#070910] px-4 py-3">
        <div className="text-xs text-white/55">{t('pcsim.leftLabel')}</div>
        <div className="tabular text-3xl font-black text-fuchsia-300 [text-shadow:0_0_22px_rgba(217,70,239,0.7)]">
          {left === null ? '∞' : formatElapsed(left)}
        </div>
      </div>
      {paid && (
        <div className="col-span-2 flex items-center justify-between bg-[#070910] px-4 py-2.5">
          <span className="flex items-center gap-1.5 text-sm text-white/55">
            <Banknote className="h-4 w-4" />
            {t('pcsim.paid')}
          </span>
          <span className="tabular text-lg font-bold text-emerald-300">{formatSum(paid)}</span>
        </div>
      )}
      <div className="col-span-2 flex items-center justify-between bg-[#070910] px-4 py-2.5">
        <span className="flex items-center gap-1.5 text-sm text-white/55">
          <Wallet className="h-4 w-4" />
          {cash ? (paid ? t('pcsim.usedSum') : t('pcsim.toPay')) : t('pcsim.balance')}
        </span>
        <span className="tabular text-lg font-bold">
          {formatSum(cash ? s.totalCharged : s.balance)}
        </span>
      </div>
    </div>
  );
}

function TabButton({
  icon: Icon,
  label,
  active,
  danger,
  onClick,
}: {
  icon: typeof Power;
  label: string;
  active?: boolean;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex flex-col items-center gap-1 rounded-xl border py-2 text-xs font-semibold transition-colors',
        danger
          ? 'border-rose-400/40 text-rose-300 hover:bg-rose-400/10'
          : active
            ? 'border-cyan-300 bg-cyan-300 text-black'
            : 'border-cyan-400/40 text-cyan-200 hover:bg-cyan-400/10',
      )}
    >
      <Icon className="h-5 w-5" />
      {label}
    </button>
  );
}

function MyOrders({ view }: { view: AgentView }) {
  if (view.orders.length === 0) {
    return <div className="py-8 text-center text-white/45">{t('pcsim.noOrders')}</div>;
  }
  return (
    <div className="flex flex-col gap-2">
      {view.orders.map((o) => (
        <div key={o.id} className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="font-semibold">{formatSum(o.total)}</span>
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-xs font-bold',
                o.status === 'DELIVERED'
                  ? 'bg-emerald-400/15 text-emerald-300'
                  : o.status === 'CANCELLED'
                    ? 'bg-white/10 text-white/50'
                    : 'bg-cyan-400/15 text-cyan-300',
              )}
            >
              {t(`orders.status.${o.status}`)}
            </span>
          </div>
          <div className="mt-1 truncate text-xs text-white/55">
            {o.items.map((it) => `${it.name} ×${it.qty}`).join(', ')}
          </div>
        </div>
      ))}
    </div>
  );
}

function OrderForm({
  view,
  session,
  onOrder,
  onDone,
}: {
  view: AgentView;
  session: AgentSession;
  onOrder: OrderFn;
  onDone: () => void;
}) {
  const [cart, setCart] = useState<Record<string, number>>({});
  const [pay, setPay] = useState<'WALLET' | 'CASH'>(session.payMode);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const items = useMemo(() => (view.catalog?.menu ?? []).flatMap((c) => c.items), [view.catalog]);
  const total = items.reduce((sum, i) => sum + BigInt(i.price) * BigInt(cart[i.id] ?? 0), 0n);
  const add = (id: string, d: number) =>
    setCart((c) => ({ ...c, [id]: Math.max(0, Math.min(20, (c[id] ?? 0) + d)) }));

  const submit = async () => {
    const list = Object.entries(cart)
      .filter(([, q]) => q > 0)
      .map(([menuItemId, qty]) => ({ menuItemId, qty }));
    if (list.length === 0) return;
    setBusy(true);
    const res = await onOrder({
      sessionId: session.id,
      payMethod: pay,
      items: list,
      note: note.trim() || null,
    });
    setBusy(false);
    if (res.ok) onDone();
    else setError(res.error ?? t('pcsim.offline'));
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        {items.map((i) => (
          <div
            key={i.id}
            className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-white/5"
          >
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">{i.name}</div>
              <div className="text-xs text-white/50">{formatSum(i.price)}</div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => add(i.id, -1)}
                className="grid h-7 w-7 place-items-center rounded-lg border border-white/15 hover:bg-white/10"
                aria-label="-"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="tabular w-5 text-center text-sm font-bold">{cart[i.id] ?? 0}</span>
              <button
                type="button"
                onClick={() => add(i.id, 1)}
                className="grid h-7 w-7 place-items-center rounded-lg border border-cyan-400/50 text-cyan-200 hover:bg-cyan-400/10"
                aria-label="+"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between border-t border-white/10 pt-2">
        <span className="text-sm text-white/60">{t('pcsim.cart')}</span>
        <span className={cn('tabular text-xl font-black', neonText)}>{formatSum(total)}</span>
      </div>
      <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 p-1">
        {(['WALLET', 'CASH'] as const).map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setPay(p)}
            className={cn(
              'rounded-lg py-1.5 text-sm font-semibold transition-colors',
              pay === p ? 'bg-cyan-300 text-black' : 'text-white/60 hover:text-white',
            )}
          >
            {p === 'WALLET' ? t('pcsim.payWallet') : t('pcsim.payCash')}
          </button>
        ))}
      </div>
      <input
        value={note}
        maxLength={200}
        onChange={(e) => setNote(e.target.value)}
        placeholder={t('pcsim.note')}
        className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm placeholder:text-white/35 focus:border-cyan-400 focus:outline-none"
      />
      {error && <div className="text-sm text-rose-300">{error}</div>}
      <button
        type="button"
        disabled={busy || total === 0n}
        onClick={() => void submit()}
        className="rounded-xl bg-cyan-300 py-2.5 font-bold text-black shadow-[0_0_20px_rgba(34,211,238,0.5)] transition-opacity disabled:opacity-40 disabled:shadow-none"
      >
        {t('pcsim.submit')}
      </button>
    </div>
  );
}
