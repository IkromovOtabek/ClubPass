'use client';

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import QRCode from 'qrcode';
import {
  Clock,
  Gamepad2,
  Minus,
  Plus,
  Power,
  ShoppingBag,
  Wallet,
  Wifi,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import { formatElapsed, formatSum } from '@/lib/money';
import { cn } from '@/lib/cn';
import { t, tMaybe } from '@/i18n';
import { useAgent, type AgentSession, type AgentView } from './use-agent';

const MINIAPP_URL = process.env.NEXT_PUBLIC_MINIAPP_URL ?? 'http://localhost:5173';

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

export function PcPreview() {
  const key = useSearchParams().get('key') ?? 'dev-agent-pc-3';
  const { view, requestEnd, order } = useAgent(key);
  const now = useNow() + view.clockOffset;
  const s = view.session;
  const unlocked = view.freeUnlock || (!!s && now < s.paidUntil);

  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden bg-[#070a12] text-[#eef1f7]">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_15%_10%,rgba(79,91,255,0.22),transparent),radial-gradient(50%_45%_at_90%_90%,rgba(139,92,246,0.18),transparent)]" />
      <div className="relative z-10 bg-white/5 px-4 py-1 text-center text-[11px] text-white/50">
        {t('pcsim.devBar', { key })}
      </div>
      <div className="relative flex min-h-0 flex-1">
        {unlocked ? (
          <Desktop view={view} now={now} onEnd={requestEnd} onOrder={order} />
        ) : (
          <LockScreen view={view} />
        )}
      </div>
    </div>
  );
}

function Header({ view }: { view: AgentView }) {
  return (
    <div>
      <div className="text-lg text-white/55">{view.ready?.clubName ?? 'ClubPass'}</div>
      <div className="text-5xl font-extrabold tracking-tight whitespace-nowrap">
        {view.ready ? t('pc.title', { n: view.ready.number }) : '—'}
      </div>
      <div className="mt-1 text-base text-white/55">{view.ready?.zoneName}</div>
    </div>
  );
}

function ConnStatus({ view }: { view: AgentView }) {
  const online = view.conn === 'online';
  const text =
    view.conn === 'connecting'
      ? t('pcsim.connecting')
      : view.conn === 'error'
        ? t('pcsim.connectError', { error: view.error ?? '' })
        : view.conn === 'offline'
          ? t('pcsim.offline')
          : null;
  return (
    <div
      className={cn(
        'flex items-center gap-2 rounded-full px-3 py-1.5 text-sm',
        online ? 'bg-emerald-500/10 text-emerald-300' : 'bg-amber-500/10 text-amber-300',
      )}
    >
      {online ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
      {text ?? t('pcsim.online')}
    </div>
  );
}

function LockScreen({ view }: { view: AgentView }) {
  const [qrImg, setQrImg] = useState<{ url: string; img: string } | null>(null);
  const qrUrl = view.qr?.url;
  useEffect(() => {
    if (!qrUrl) return;
    void QRCode.toDataURL(qrUrl, { margin: 1, width: 640, errorCorrectionLevel: 'M' }).then((img) =>
      setQrImg({ url: qrUrl, img }),
    );
  }, [qrUrl]);
  const img = qrImg && qrImg.url === qrUrl ? qrImg.img : null;
  const devLink = view.qr
    ? `${MINIAPP_URL}/?id=900000001&name=Smoke&startapp=pc_${view.qr.token}`
    : null;

  return (
    <div className="flex flex-1 flex-col px-8 py-8 xl:px-12 xl:py-10">
      <div className="flex items-start justify-between gap-6">
        <Header view={view} />
        <ConnStatus view={view} />
      </div>

      <div className="flex flex-1 items-center justify-center">
        {view.maintenance ? (
          <div className="flex flex-col items-center gap-4 text-center">
            <div className="grid h-24 w-24 place-items-center rounded-3xl bg-amber-500/15 text-amber-300">
              <Wrench className="h-12 w-12" />
            </div>
            <div className="text-5xl font-extrabold text-amber-300">
              {t('pcsim.maintenanceTitle')}
            </div>
            <div className="text-xl text-white/60">{t('pcsim.maintenanceText')}</div>
          </div>
        ) : (
          <div className="flex flex-col items-center text-center">
            <div className="relative rounded-[28px] bg-white p-5 shadow-[0_30px_80px_-20px_rgba(79,91,255,0.55)]">
              <div className="grid h-[300px] w-[300px] place-items-center">
                {img ? (
                  <img src={img} alt="QR" className="h-full w-full [image-rendering:pixelated]" />
                ) : (
                  <span className="px-6 text-base text-slate-500">{t('pcsim.qrWait')}</span>
                )}
              </div>
            </div>
            <div className="mt-8 text-3xl font-bold">{t('pcsim.scan')}</div>
            <div className="mt-2 text-lg text-white/55">{t('pcsim.scanHint')}</div>
            {view.endedReason && (
              <div className="mt-6 rounded-full bg-amber-500/10 px-4 py-2 text-amber-300">
                {t('pcsim.ended')} · {tMaybe('sessions.reason.' + view.endedReason)}
              </div>
            )}
            {devLink && (
              <a
                href={devLink}
                target="_blank"
                rel="noreferrer"
                className="mt-6 rounded-xl border border-white/15 px-4 py-2 text-sm text-white/70 transition-colors hover:bg-white/10 hover:text-white"
              >
                {t('pcsim.openMiniApp')}
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const GAME_TINTS = [
  'from-indigo-500 to-violet-600',
  'from-rose-500 to-orange-500',
  'from-emerald-500 to-teal-600',
  'from-sky-500 to-blue-600',
  'from-fuchsia-500 to-pink-600',
  'from-amber-500 to-red-500',
];

function Desktop({
  view,
  now,
  onEnd,
  onOrder,
}: {
  view: AgentView;
  now: number;
  onEnd: (sessionId: string) => Promise<void>;
  onOrder: ReturnType<typeof useAgent>['order'];
}) {
  const [launched, setLaunched] = useState<string | null>(null);
  const games = view.catalog?.games ?? [];
  return (
    <>
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto px-8 py-8 xl:px-12 xl:py-10">
        <div className="flex items-start justify-between gap-6">
          <Header view={view} />
          <ConnStatus view={view} />
        </div>
        <h2 className="mt-10 mb-4 text-sm font-bold tracking-[0.15em] text-white/50 uppercase">
          {t('pcsim.games')}
        </h2>
        {games.length === 0 ? (
          <div className="text-white/50">{t('pcsim.noGames')}</div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-5">
            {games.map((g, i) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setLaunched(g.name)}
                className="group relative aspect-[4/5] overflow-hidden rounded-2xl text-left ring-1 ring-white/10 transition-transform hover:-translate-y-1"
              >
                <div
                  className={cn(
                    'absolute inset-0 bg-linear-to-br opacity-90',
                    GAME_TINTS[i % GAME_TINTS.length],
                  )}
                />
                <Gamepad2 className="absolute top-1/2 left-1/2 h-20 w-20 -translate-x-1/2 -translate-y-1/2 text-white/25 transition-transform group-hover:scale-110" />
                <div className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/70 to-transparent p-4 pt-10">
                  <div className="text-lg leading-tight font-bold">{g.name}</div>
                </div>
              </button>
            ))}
          </div>
        )}
        {launched && (
          <div className="mt-6 self-start rounded-xl bg-white/10 px-4 py-2 text-sm">
            {t('pcsim.launched', { name: launched })}
          </div>
        )}
      </div>
      <SessionPanel view={view} now={now} onEnd={onEnd} onOrder={onOrder} />
    </>
  );
}

function SessionPanel({
  view,
  now,
  onEnd,
  onOrder,
}: {
  view: AgentView;
  now: number;
  onEnd: (sessionId: string) => Promise<void>;
  onOrder: ReturnType<typeof useAgent>['order'];
}) {
  const s = view.session;
  const [ordering, setOrdering] = useState(false);
  const mode = !s
    ? t('pcsim.freeMode')
    : s.payMode === 'CASH'
      ? t('pcsim.cashMode')
      : t('pcsim.walletMode');

  return (
    <aside className="m-6 ml-0 flex w-[300px] shrink-0 xl:w-[360px] flex-col gap-4 overflow-y-auto rounded-3xl border border-white/10 bg-white/[0.06] p-5 backdrop-blur-xl">
      <div className="flex items-center justify-between text-sm">
        <span className="font-semibold text-white/70">
          {view.ready ? t('pc.title', { n: view.ready.number }) : ''}
        </span>
        <span
          className={cn(
            'rounded-full px-2.5 py-0.5 text-xs font-bold',
            s?.payMode === 'CASH'
              ? 'bg-amber-500/15 text-amber-300'
              : 'bg-indigo-500/20 text-indigo-300',
          )}
        >
          {mode}
        </span>
      </div>

      {s && <SessionStats s={s} now={now} />}

      {view.warningMinutes !== undefined && s && (
        <div className="rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
          {t('pcsim.warning', { m: view.warningMinutes })}
        </div>
      )}

      {s && ordering && (
        <OrderForm view={view} session={s} onOrder={onOrder} onClose={() => setOrdering(false)} />
      )}

      {view.orders.length > 0 && (
        <div>
          <div className="mb-2 text-xs font-bold tracking-wider text-white/45 uppercase">
            {t('pcsim.myOrders')}
          </div>
          <div className="flex flex-col gap-1.5">
            {view.orders.map((o) => (
              <div
                key={o.id}
                className="flex items-center justify-between rounded-xl bg-white/5 px-3 py-2 text-sm"
              >
                <span className="truncate">
                  {o.items.map((i) => `${i.name} ×${i.qty}`).join(', ')}
                </span>
                <span className="ml-2 shrink-0 text-xs text-white/60">
                  {t(`orders.status.${o.status}`)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {s && (
        <div className="mt-auto grid grid-cols-2 gap-3 pt-2">
          <button
            type="button"
            onClick={() => setOrdering((v) => !v)}
            className="flex items-center justify-center gap-2 rounded-xl bg-[#4f5bff] px-4 py-3 font-semibold transition-colors hover:bg-[#4450f0]"
          >
            {ordering ? <X className="h-4 w-4" /> : <ShoppingBag className="h-4 w-4" />}
            {ordering ? t('pcsim.closeOrder') : t('pcsim.order')}
          </button>
          <button
            type="button"
            onClick={() => {
              if (window.confirm(t('pcsim.exitConfirm'))) void onEnd(s.id);
            }}
            className="flex items-center justify-center gap-2 rounded-xl bg-[#f04438] px-4 py-3 font-semibold transition-colors hover:bg-[#e0352a]"
          >
            <Power className="h-4 w-4" />
            {t('pcsim.exit')}
          </button>
        </div>
      )}
    </aside>
  );
}

function SessionStats({ s, now }: { s: AgentSession; now: number }) {
  const used = Math.max(0, (now - s.startedAt) / 1000);
  const leftSec = Math.max(0, (s.paidUntil - now) / 1000);
  const cash = s.payMode === 'CASH';
  return (
    <div className="rounded-2xl bg-linear-to-br from-[#4f5bff] to-violet-600 p-4 shadow-lg shadow-indigo-900/40">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-xs text-white/70">
            <Clock className="h-3.5 w-3.5" />
            {t('pcsim.used')}
          </div>
          <div className="tabular text-3xl font-extrabold tracking-tight">
            {formatElapsed(used)}
          </div>
        </div>
        <div>
          <div className="flex items-center gap-1.5 text-xs text-white/70">
            <Wallet className="h-3.5 w-3.5" />
            {cash ? t('pcsim.toPay') : t('pcsim.balance')}
          </div>
          <div className="tabular text-xl font-bold">
            {formatSum(cash ? s.totalCharged : s.balance)}
          </div>
        </div>
      </div>
      <div className="mt-3 border-t border-white/20 pt-2 text-sm text-white/80">
        {cash && !s.prepaidMinutes
          ? t('pcsim.untilExit')
          : t('pcsim.left', { time: formatElapsed(leftSec) })}
      </div>
    </div>
  );
}

function OrderForm({
  view,
  session,
  onOrder,
  onClose,
}: {
  view: AgentView;
  session: AgentSession;
  onOrder: ReturnType<typeof useAgent>['order'];
  onClose: () => void;
}) {
  const [cart, setCart] = useState<Record<string, number>>({});
  const [pay, setPay] = useState<'WALLET' | 'CASH'>(session.payMode);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const items = useMemo(
    () => (view.catalog?.menu ?? []).flatMap((c) => c.items.map((i) => ({ ...i, cat: c.name }))),
    [view.catalog],
  );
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
    if (res.ok) {
      setCart({});
      setNote('');
      setMsg({ ok: true, text: t('pcsim.orderSent') });
      setTimeout(onClose, 1200);
    } else {
      setMsg({ ok: false, text: res.error ?? t('pcsim.offline') });
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-black/25 p-3">
      <div className="flex max-h-72 flex-col gap-1 overflow-y-auto pr-1">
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
                className="grid h-7 w-7 place-items-center rounded-lg bg-white/10 hover:bg-white/20"
                aria-label="-"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="tabular w-5 text-center text-sm font-bold">{cart[i.id] ?? 0}</span>
              <button
                type="button"
                onClick={() => add(i.id, 1)}
                className="grid h-7 w-7 place-items-center rounded-lg bg-white/10 hover:bg-white/20"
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
        <span className="tabular text-lg font-extrabold">{formatSum(total)}</span>
      </div>
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-white/5 p-1">
        {(['WALLET', 'CASH'] as const).map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setPay(p)}
            className={cn(
              'rounded-lg py-1.5 text-sm font-semibold transition-colors',
              pay === p ? 'bg-white text-slate-900' : 'text-white/60 hover:text-white',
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
        className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm placeholder:text-white/35 focus:border-[#4f5bff] focus:outline-none"
      />
      {msg && (
        <div className={cn('text-sm', msg.ok ? 'text-emerald-300' : 'text-rose-300')}>
          {msg.text}
        </div>
      )}
      <button
        type="button"
        disabled={busy || total === 0n}
        onClick={() => void submit()}
        className="rounded-xl bg-emerald-500 py-2.5 font-semibold transition-colors hover:bg-emerald-600 disabled:opacity-40"
      >
        {t('pcsim.submit')}
      </button>
    </div>
  );
}
