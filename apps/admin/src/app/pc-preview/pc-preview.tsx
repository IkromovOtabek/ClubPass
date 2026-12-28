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
import { ARENA_CLIP, pcThemeVars } from '@/lib/pc-themes';
import {
  gameCoverNeedsContain,
  pcThemeOf,
  pcThemeOptionsOf,
  resolvePcTheme,
  type PcThemeSpec,
} from '@clubpass/shared';
import { assetSrc } from '@/lib/assets';
import { cn } from '@/lib/cn';
import { t, tMaybe } from '@/i18n';
import { BannerCarousel } from '@/components/pc-banner';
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

const neonText =
  'text-cyan-300 [text-shadow:0_0_22px_color-mix(in_srgb,var(--color-cyan-400)_75%,transparent)]';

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
  // QR yangilanayotganda eskisi turadi — yangisi tayyor bo'lguncha bo'sh joy chiqib, ekran miltillamasin
  return value && img ? img.img : null;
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
  // Dev: ?theme= bilan klub sozlamasidan qat'i nazar shablonni ko'rish
  const theme = pcThemeOf(useSearchParams().get('theme') ?? view.theme);
  const spec = resolvePcTheme(theme, pcThemeOptionsOf(view.themeOptions));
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
      data-pc-glow={spec.glow ? undefined : 'off'}
      style={{
        ...pcBackgroundStyle(view.background),
        ...pcThemeVars(spec),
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
            spec={spec}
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
  const [codeOpen, setCodeMode] = useState(false);
  // Internetsiz klub: QR yo'q (yoki internet uzilib, muddati o'tgan) bo'lsa darhol kod so'raladi
  const offline = view.ready?.config.offline === true;
  const noQr = offline && !(view.qr && Date.parse(view.qr.expiresAt) > now);
  const codeMode = codeOpen || noQr;
  const qrImg = useQrImage(view.qr?.url);
  const appImg = useQrImage(DOWNLOAD_URL);
  const img = download ? appImg : qrImg;
  const lockBanners = useMemo(
    () => (view.catalog?.banners ?? []).filter((b) => b.onLock),
    [view.catalog],
  );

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
            <div className="rounded-full border border-fuchsia-400/60 px-4 py-1 text-fuchsia-300 shadow-[0_0_18px_color-mix(in_srgb,var(--color-fuchsia-400)_45%,transparent)]">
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
          <CodePad onSubmit={onCodeLogin} onBack={noQr ? undefined : () => setCodeMode(false)} />
        ) : (
          <div className="flex flex-col items-center text-center">
            <div
              className={cn(
                'rounded-[28px] p-1 transition-shadow',
                download
                  ? '[background:linear-gradient(135deg,var(--color-fuchsia-400),#f97316)] shadow-[0_0_40px_color-mix(in_srgb,var(--color-fuchsia-400)_70%,transparent),0_0_90px_rgba(249,115,22,0.35)]'
                  : '[background:linear-gradient(135deg,var(--color-cyan-400),var(--color-fuchsia-400))] shadow-[0_0_40px_color-mix(in_srgb,var(--color-cyan-400)_70%,transparent),0_0_90px_color-mix(in_srgb,var(--color-fuchsia-400)_35%,transparent)]',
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
            {/* Glavniy manzili faqat klub tarmog'ida — telefon ilovani u yerdan ololmaydi */}
            {!offline && (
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
            )}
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
      {lockBanners.length > 0 && !view.maintenance && !view.paused && (
        <BannerCarousel
          banners={lockBanners}
          intervalSec={view.catalog?.bannerIntervalSec ?? 8}
          noGameButton
          className="mt-6 h-[200px] shrink-0 text-[15px]"
        />
      )}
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
  /** Yo'q — orqaga tugmasi chiqmaydi (internetsiz klub) */
  onBack?: () => void;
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
      <KeyRound className="h-14 w-14 text-cyan-300 drop-shadow-[0_0_18px_color-mix(in_srgb,var(--color-cyan-400)_70%,transparent)]" />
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
          className="w-[320px] rounded-2xl border border-cyan-400/50 bg-black/40 px-6 py-4 text-center font-mono text-5xl tracking-[0.4em] text-white outline-none focus:border-cyan-300 focus:shadow-[0_0_24px_color-mix(in_srgb,var(--color-cyan-400)_50%,transparent)]"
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
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="mt-6 flex items-center gap-2 text-base text-white/60 hover:text-white"
        >
          <ArrowLeft className="h-5 w-5" />
          {t('pcsim.codeBack')}
        </button>
      )}
    </div>
  );
}

// ─── Ochiq ekran ────────────────────────────────────────────────────────────

function Desktop({
  view,
  spec,
  now,
  settings,
  onSettings,
  onEnd,
  onOrder,
  chat,
}: {
  view: AgentView;
  spec: PcThemeSpec;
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
  // Juft kartalar ikkinchi urg'u rangida (neon: ko'k/pushti)
  const pinkOf = useMemo(() => new Map(games.map((g, i) => [g.id, i % 2 === 1])), [games]);
  const [hovered, setHovered] = useState<string | null>(null);
  const tile = (g: (typeof games)[number], width?: number) => (
    <GameTile
      key={g.id}
      name={g.name}
      icon={assetSrc(g.iconUrl)}
      pink={pinkOf.get(g.id) ?? false}
      ratio={spec.tileRatio}
      width={width}
      compact={spec.tileWidth < 180}
      angular={spec.shape === 'angular'}
      onHover={() => setHovered(g.id)}
      onOpen={() => setLaunched(g.name)}
    />
  );
  const gridStyle = {
    gridTemplateColumns: `repeat(auto-fill,minmax(${spec.tileWidth}px,1fr))`,
  };
  const sectionHeader = (group: string, count: number) => (
    <div className="mb-4 flex items-center gap-3">
      <h3 className="text-xl font-black tracking-wide uppercase">
        {group || t('pcsim.otherGroup')}
      </h3>
      <span className="text-sm text-white/45">{count}</span>
      <div className="h-px flex-1 bg-linear-to-r from-cyan-400/40 to-transparent" />
    </div>
  );
  const angular = spec.shape === 'angular';
  const chips = groups.length > 1 && (
    <div className="mt-6 flex flex-wrap gap-2">
      {[null, ...groups.map(([k]) => k)].map((k) => (
        <button
          key={k ?? '__all'}
          type="button"
          onClick={() => setFilter(k)}
          style={angular ? { clipPath: ARENA_CLIP(8) } : undefined}
          className={cn(
            'border px-4 py-1.5 text-sm font-semibold transition-colors',
            angular ? 'rounded-none px-5 py-2' : 'rounded-full',
            filter === k
              ? 'border-cyan-300 bg-cyan-300 text-black shadow-[0_0_16px_color-mix(in_srgb,var(--color-cyan-400)_60%,transparent)]'
              : 'border-white/15 text-white/70 hover:border-cyan-400/60 hover:text-white',
          )}
        >
          {k === null ? t('pcsim.allGames') : k || t('pcsim.otherGroup')}
        </button>
      ))}
    </div>
  );
  const sections = shown.map(([group, list]) => (
    <section key={group || '__other'} className="mt-8">
      {groups.length > 1 && sectionHeader(group, list.length)}
      <div className="grid gap-6" style={gridStyle}>
        {list.map((g) => tile(g))}
      </div>
    </section>
  ));
  // Kinoteatr: orqada tanlangan (sichqoncha ustidagi) o'yinning xira rasmi
  const backdropGame =
    spec.layout === 'posters'
      ? (games.find((g) => g.id === hovered && g.iconUrl) ?? games.find((g) => g.iconUrl))
      : undefined;

  const heroGame = games[0];
  // Admin sozlagan bannerlar (o'yinlar oynasi); GAME — «O'ynash» o'sha o'yinni ochadi
  const launcherBanners = useMemo(
    () =>
      (view.catalog?.banners ?? []).filter(
        (b) => b.onLauncher && (b.kind === 'PROMO' || games.some((g) => g.id === b.gameId)),
      ),
    [view.catalog, games],
  );
  const carousel =
    launcherBanners.length > 0 ? (
      <BannerCarousel
        banners={launcherBanners}
        intervalSec={view.catalog?.bannerIntervalSec ?? 8}
        onAction={(b) => {
          const g = games.find((x) => x.id === b.gameId);
          if (g) setLaunched(g.name);
        }}
        className="mt-6 h-[230px] shrink-0 text-[16px]"
      />
    ) : null;
  let body: React.ReactNode;
  if (games.length === 0) {
    body = <div className="mt-10 text-white/50">{t('pcsim.noGames')}</div>;
  } else if (spec.layout === 'sidebar') {
    // Kutubxona: chapda guruhlar ro'yxati, o'ngda ixcham to'r
    body = (
      <div className="mt-6 flex min-h-0 gap-8">
        <nav className="sticky top-0 flex w-56 shrink-0 flex-col gap-1 self-start rounded-2xl border border-white/10 bg-black/35 p-3 backdrop-blur">
          {[null, ...groups.map(([k]) => k)].map((k) => {
            const count =
              k === null ? games.length : (groups.find(([g]) => g === k)?.[1].length ?? 0);
            return (
              <button
                key={k ?? '__all'}
                type="button"
                onClick={() => setFilter(k)}
                className={cn(
                  'flex items-center justify-between rounded-xl px-3 py-2.5 text-left text-base font-semibold transition-colors',
                  filter === k
                    ? 'bg-cyan-400/20 text-cyan-200'
                    : 'text-white/70 hover:bg-white/5 hover:text-white',
                )}
              >
                <span className="truncate">
                  {k === null ? t('pcsim.allGames') : k || t('pcsim.otherGroup')}
                </span>
                <span className="text-sm text-white/45">{count}</span>
              </button>
            );
          })}
        </nav>
        <div className="min-w-0 flex-1">
          {shown.map(([group, list]) => (
            <section key={group || '__other'} className="mb-8">
              {groups.length > 1 && sectionHeader(group, list.length)}
              <div className="grid gap-4" style={gridStyle}>
                {list.map((g) => tile(g))}
              </div>
            </section>
          ))}
        </div>
      </div>
    );
  } else if (spec.layout === 'rows') {
    // Vitrina: tepada 3 ta tavsiya (katalog tartibida birinchilar), pastda guruh qatorlari
    const featured = games.slice(0, 3);
    body = (
      <>
        <div className="mt-6 grid grid-cols-3 gap-5">
          {featured.map((g) => (
            <FeaturedCard
              key={g.id}
              name={g.name}
              group={g.group}
              icon={assetSrc(g.iconUrl)}
              pink={pinkOf.get(g.id) ?? false}
              onOpen={() => setLaunched(g.name)}
            />
          ))}
        </div>
        {groups.map(([group, list]) => (
          <section key={group || '__other'} className="mt-8">
            {sectionHeader(groups.length > 1 ? group : t('pcsim.allGames'), list.length)}
            <div className="flex flex-wrap gap-4 pt-1 pb-3">
              {list.map((g) => tile(g, spec.tileWidth))}
            </div>
          </section>
        ))}
      </>
    );
  } else if (spec.layout === 'hero' && carousel) {
    // Arena + admin bannerlari: tepada karusel, pastda filtr va qiya burchakli kartalar
    body = (
      <>
        {carousel}
        {chips}
        {sections}
      </>
    );
  } else if (spec.layout === 'hero' && spec.banner && heroGame) {
    // Arena: tepada birinchi o'yin — keng banner, pastda filtr va qiya burchakli kartalar
    const top = heroGame;
    body = (
      <>
        <HeroBanner
          name={top.name}
          group={top.group}
          icon={assetSrc(top.iconUrl)}
          total={games.length}
          onOpen={() => setLaunched(top.name)}
        />
        {chips}
        {sections}
      </>
    );
  } else {
    // Neon, Minimal, Kinoteatr: filtr chiplari va guruh bo'limlari
    body = (
      <>
        {chips}
        {sections}
      </>
    );
  }

  return (
    <>
      {backdropGame && (
        <img
          key={backdropGame.id}
          src={assetSrc(backdropGame.iconUrl) ?? undefined}
          alt=""
          className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-30 blur-3xl transition-opacity duration-500"
        />
      )}
      {/* O'yinlar — o'ng tepadagi panel uchun joy qoldiriladi */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-y-auto [scrollbar-width:none] py-8 pr-[420px] pl-14">
        <TopLeftHud now={now} />
        {spec.layout !== 'hero' && carousel}
        {body}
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
 * Karta rasmi (Windows agentidagi `AddCover` bilan bir xil): nisbati kartaga mos rasm
 * kartani to'liq qoplaydi; mos kelmasa (2:3 muqova, banner, kvadrat logo) — butunligicha,
 * atrofi xira nusxa bilan to'ladi.
 */
function GameCover({ src, ratio: cardRatio }: { src: string; ratio: number }) {
  const [fit, setFit] = useState(false);
  const zoom = 'transition-transform duration-200 group-hover:scale-105';
  return (
    <>
      <img
        src={src}
        alt=""
        onLoad={(e) => {
          const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
          setFit(gameCoverNeedsContain(cardRatio, h > 0 ? w / h : 0));
        }}
        className={cn(
          'absolute inset-0 h-full w-full object-cover',
          fit ? 'scale-110 opacity-60 blur-xl' : zoom,
        )}
      />
      {fit && (
        <img
          src={src}
          alt=""
          className={cn('absolute inset-0 h-full w-full object-contain', zoom)}
        />
      )}
    </>
  );
}

function GameTile({
  name,
  icon,
  pink,
  ratio,
  width,
  compact,
  angular,
  onHover,
  onOpen,
}: {
  name: string;
  icon?: string | null;
  pink: boolean;
  /** Eni/bo'yi (shablondan) */
  ratio: number;
  /** Gorizontal qatorda — qat'iy en (px) */
  width?: number;
  /** Kichik karta — nom va tugma ixchamroq */
  compact?: boolean;
  /** Arena: burchaklari qiya kesilgan, yumaloqsiz */
  angular?: boolean;
  onHover?: () => void;
  onOpen: () => void;
}) {
  return (
    <div
      onMouseEnter={onHover}
      style={{ aspectRatio: String(ratio), width, clipPath: angular ? ARENA_CLIP(18) : undefined }}
      className={cn(
        // Chekka barcha kartada bir xil, ingichka va nursiz (agentdagi TileBorder bilan bir xil)
        'group relative shrink-0 overflow-hidden border border-white/28 bg-white/[0.03] transition-all duration-200 hover:-translate-y-1',
        angular ? 'rounded-none' : 'rounded-[14px]',
        pink ? 'hover:border-fuchsia-400' : 'hover:border-cyan-400',
      )}
    >
      {icon ? (
        <GameCover src={icon} ratio={ratio} />
      ) : (
        <Gamepad2
          className={cn(
            'absolute top-[38%] left-1/2 h-20 w-20 -translate-x-1/2 -translate-y-1/2 opacity-30 transition-transform duration-200 group-hover:scale-110',
            pink ? 'text-fuchsia-300' : 'text-cyan-300',
          )}
        />
      )}
      <div
        className={cn(
          'absolute inset-x-0 bottom-0 bg-linear-to-t from-black/80 to-transparent',
          compact ? 'p-2.5 pt-10' : 'p-4 pt-12',
        )}
      >
        <div
          className={cn('line-clamp-2 leading-tight font-bold', compact ? 'text-sm' : 'text-lg')}
        >
          {name}
        </div>
      </div>
      {/* Arena: qiya burchak ramka o'rnida — tanlanganda ichki chiziq */}
      {angular && (
        <div
          className={cn(
            'pointer-events-none absolute inset-0 opacity-0 transition-opacity group-hover:opacity-100',
            pink
              ? 'shadow-[inset_0_0_0_3px_var(--color-fuchsia-400)]'
              : 'shadow-[inset_0_0_0_3px_var(--color-cyan-400)]',
          )}
        />
      )}
      {/* Sichqoncha ustiga kelganda — "Ochish" */}
      <div className="absolute inset-0 grid place-items-center bg-black/55 opacity-0 backdrop-blur-[2px] transition-opacity duration-200 group-hover:opacity-100">
        <button
          type="button"
          onClick={onOpen}
          className={cn(
            'flex items-center gap-2 rounded-xl font-bold text-black transition-transform hover:scale-105',
            compact ? 'px-4 py-2 text-sm' : 'px-6 py-3 text-base',
            pink
              ? 'bg-fuchsia-400 shadow-[0_0_24px_color-mix(in_srgb,var(--color-fuchsia-400)_80%,transparent)]'
              : 'bg-cyan-300 shadow-[0_0_24px_color-mix(in_srgb,var(--color-cyan-400)_80%,transparent)]',
          )}
        >
          <Play className="h-5 w-5 fill-current" />
          {t('pcsim.open')}
        </button>
      </div>
    </div>
  );
}

/** Arena: keng banner — xira muqova fon, o'ngda muqova, chapda guruh, nom va «O'ynash» */
function HeroBanner({
  name,
  group,
  icon,
  total,
  onOpen,
}: {
  name: string;
  group?: string | null;
  icon?: string | null;
  total: number;
  onOpen: () => void;
}) {
  return (
    <div
      className="relative mt-6 h-[230px] shrink-0 overflow-hidden bg-linear-to-r from-cyan-400/40 to-fuchsia-400/40"
      style={{ clipPath: ARENA_CLIP(34) }}
    >
      {icon && (
        <>
          <img
            src={icon}
            alt=""
            className="absolute inset-0 h-full w-full scale-110 object-cover opacity-60 blur-2xl"
          />
          <img
            src={icon}
            alt=""
            className="absolute top-1/2 right-10 h-[84%] -translate-y-1/2 object-cover shadow-2xl"
            style={{ clipPath: ARENA_CLIP(14) }}
          />
        </>
      )}
      <div className="absolute inset-0 bg-linear-to-r from-black/90 via-black/55 to-transparent" />
      <div className="relative flex h-full flex-col justify-center px-9">
        {group && (
          <span className="self-start bg-cyan-400 px-2.5 py-1 text-xs font-bold tracking-[0.2em] text-black uppercase">
            {group}
          </span>
        )}
        <div className="mt-3 line-clamp-1 max-w-[70%] text-5xl leading-tight font-black tracking-wide uppercase italic">
          {name}
        </div>
        <div className="mt-5 flex gap-3">
          <button
            type="button"
            onClick={onOpen}
            style={{ clipPath: 'polygon(12px 0, 100% 0, calc(100% - 12px) 100%, 0 100%)' }}
            className="flex items-center gap-2 bg-cyan-400 px-9 py-3 text-lg font-black tracking-wider text-black uppercase transition-transform hover:scale-105"
          >
            <Play className="h-5 w-5 fill-current" />
            {t('pcsim.play')}
          </button>
          <span className="flex items-center border border-white/30 bg-black/30 px-5 text-base font-semibold text-white/85">
            {t('pcsim.gamesCount', { n: total })}
          </span>
        </div>
      </div>
    </div>
  );
}

/** Vitrina: katta gorizontal tavsiya kartasi (muqova xira fon + butun rasm, nom va «Ochish») */
function FeaturedCard({
  name,
  group,
  icon,
  pink,
  onOpen,
}: {
  name: string;
  group?: string | null;
  icon?: string | null;
  pink: boolean;
  onOpen: () => void;
}) {
  return (
    <div className="group relative aspect-video overflow-hidden rounded-2xl border border-white/20 bg-white/[0.04]">
      {icon && (
        <>
          <img
            src={icon}
            alt=""
            className="absolute inset-0 h-full w-full scale-110 object-cover opacity-50 blur-xl"
          />
          <img
            src={icon}
            alt=""
            className="absolute top-1/2 left-5 h-[82%] -translate-y-1/2 rounded-xl object-cover shadow-2xl transition-transform duration-200 group-hover:scale-105"
          />
        </>
      )}
      <div className="absolute inset-0 bg-linear-to-r from-transparent via-black/30 to-black/75" />
      <div className="absolute inset-y-0 right-0 flex w-1/2 flex-col justify-center gap-3 pr-6">
        {group && (
          <span className="text-xs tracking-[0.25em] text-fuchsia-300 uppercase">{group}</span>
        )}
        <div className="line-clamp-2 text-2xl leading-tight font-black">{name}</div>
        <button
          type="button"
          onClick={onOpen}
          className={cn(
            'flex items-center gap-2 self-start rounded-xl px-5 py-2.5 text-base font-bold text-black transition-transform hover:scale-105',
            pink ? 'bg-fuchsia-400' : 'bg-cyan-300',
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
    <aside className="absolute top-4 right-4 bottom-4 flex w-[380px] flex-col rounded-2xl border border-cyan-400/30 bg-[#070910]/90 shadow-[0_0_40px_color-mix(in_srgb,var(--color-cyan-400)_15%,transparent)] backdrop-blur-xl">
      {/* Tezkor sozlamalar: quloqchin, mikrofon, sichqoncha, yorqinlik, klaviatura */}
      <SettingsBar value={settings} onChange={onSettings} />
      {/* Sarlavha: joy raqami, zona, holat */}
      <div className="flex items-center gap-3 border-b border-white/10 bg-white/[0.03] px-4 py-3">
        <div className="flex flex-col items-center rounded-xl border border-cyan-400/50 px-3 py-1 shadow-[0_0_14px_color-mix(in_srgb,var(--color-cyan-400)_35%,transparent)]">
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

      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:none] p-4">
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
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto [scrollbar-width:none]">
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
        <div className="tabular text-3xl font-black text-fuchsia-300 [text-shadow:0_0_22px_color-mix(in_srgb,var(--color-fuchsia-400)_70%,transparent)]">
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

/** Buyurtma vaqti (kompyuter soati bo'yicha) */
function hhmm(iso: string): string {
  const d = new Date(iso);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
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
          <div className="mt-1 flex flex-wrap gap-x-2 text-[11px] text-white/40">
            <span className="tabular-nums">{hhmm(o.createdAt)}</span>
            {o.byStaff && <span className="text-violet-300/80">{t('pcsim.byStaff')}</span>}
            {o.payMethod === 'CASH' && !o.paid && o.status !== 'CANCELLED' && (
              <span className="text-amber-300/80">{t('pcsim.cashDue')}</span>
            )}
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
        className="rounded-xl bg-cyan-300 py-2.5 font-bold text-black shadow-[0_0_20px_color-mix(in_srgb,var(--color-cyan-400)_50%,transparent)] transition-opacity disabled:opacity-40 disabled:shadow-none"
      >
        {t('pcsim.submit')}
      </button>
    </div>
  );
}
