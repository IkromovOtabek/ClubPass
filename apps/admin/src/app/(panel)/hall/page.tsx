'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import {
  AlarmClockPlus,
  AlertTriangle,
  AppWindow,
  Banknote,
  CalendarClock,
  Camera,
  MonitorPlay,
  CircleStop,
  Gamepad2,
  Gift,
  LayoutGrid,
  Lock,
  LockOpen,
  Monitor,
  MoreVertical,
  Pause,
  Play,
  Power,
  PowerOff,
  RefreshCw,
  ShoppingBag,
  Trash2,
  TriangleAlert,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { api, errorText } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { formatElapsed, formatMinutes, formatSum, sumInputToTiyin } from '@/lib/money';
import {
  useActiveSessions,
  useBookings,
  useClubMutation,
  usePackages,
  usePcs,
  useShift,
  useZones,
} from '@/lib/queries';
import { packageLength } from '@/lib/packages';
import type { AdminSession, Booking, Pc } from '@/lib/types';
import { clubHm } from '@/lib/time';
import { cn } from '@/lib/cn';
import { BlockGrid } from '@/components/block-grid';
import { PcAppsDialog, ScreenshotDialog } from '@/components/programs';
import { RemoteScreenDialog } from '@/components/remote-screen';
import { useToast } from '@/components/toast';
import { OwnerOverview } from './owner-overview';
import { HallMap } from './hall-map';
import { BulkCloseDialog } from './bulk-close-dialog';
import { PcOrderDialog } from './pc-order-dialog';
import { pcIssues } from '@clubpass/shared';
import { GuideBanner } from '@/lib/guide';
import { t } from '@/i18n';
import {
  Badge,
  Button,
  Card,
  Dialog,
  Empty,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  Spinner,
  actionChip,
  type ActionColor,
} from '@/components/ui';

const statusTone = {
  OFFLINE: 'neutral',
  IDLE: 'green',
  IN_USE: 'blue',
  MAINTENANCE: 'amber',
} as const;

/** Har soniyada yangilanadigan "hozir" (o'tgan vaqtni ko'rsatish uchun) */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** `reason` — xavfli amal: sabab yozilmaguncha tasdiqlab bo'lmaydi (audit'ga tushadi) */
type Confirm = {
  text: string;
  danger?: boolean;
  reason?: boolean;
  run: (reason?: string) => void;
} | null;

/** Shu soniyadan kam qolsa — vaqti tugayapti */
const ENDING_SOON_SEC = 5 * 60;

const STAT_ORDER: Pc['status'][] = ['IN_USE', 'IDLE', 'MAINTENANCE', 'OFFLINE'];

/** Holat bo'yicha rang: ikonka foni, matn va kartochka yuqorisidagi chiziq */
const statusStyle: Record<Pc['status'], { icon: LucideIcon; tint: string; bar: string }> = {
  IN_USE: { icon: Gamepad2, tint: 'bg-primary/12 text-primary', bar: 'bg-primary' },
  IDLE: { icon: Monitor, tint: 'bg-success/12 text-success', bar: 'bg-success' },
  MAINTENANCE: { icon: Wrench, tint: 'bg-warning/15 text-warning-foreground', bar: 'bg-warning' },
  OFFLINE: { icon: PowerOff, tint: 'bg-muted text-muted-foreground', bar: 'bg-border' },
};

function StatTile({
  status,
  value,
  total,
}: {
  status: Pc['status'];
  value: number;
  total: number;
}) {
  const st = statusStyle[status];
  return (
    <Card className="flex items-center gap-4 p-4">
      <div className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-xl', st.tint)}>
        <st.icon className="h-5 w-5" />
      </div>
      <div className="min-w-0">
        <div className="text-muted-foreground truncate text-sm font-medium">
          {t(`pc.status.${status}`)}
        </div>
        <div className="tabular text-2xl leading-tight font-extrabold">
          {value}
          <span className="text-muted-foreground text-sm font-semibold"> / {total}</span>
        </div>
      </div>
    </Card>
  );
}

type HallView = 'cards' | 'map';
const VIEW_KEY = 'clubpass.hall.view';
type BulkAction = 'reboot' | 'shutdown' | 'wake' | 'maintenanceOn' | 'maintenanceOff';

export default function HallPage() {
  const { isManager, club, base } = useClub();
  const qc = useQueryClient();
  const toast = useToast();
  const [view, setViewState] = useState<HallView>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === 'map' ? 'map' : 'cards';
    } catch {
      return 'cards';
    }
  });
  const setView = (v: HallView) => {
    setViewState(v);
    setSelected(new Set());
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      // brauzer xotirasi yopiq
    }
  };
  /** Tanlash rejimi: bir nechta PC'ga birdaniga amal (egasi/admin) */
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkClose, setBulkClose] = useState(false);
  const pcs = usePcs();
  const zones = useZones();
  const sessions = useActiveSessions();
  const shift = useShift();
  const now = useNow();
  const [cashFor, setCashFor] = useState<Pc | null>(null);
  const [ended, setEnded] = useState<{ n: number; s: AdminSession } | null>(null);
  const [confirm, setConfirmState] = useState<Confirm>(null);
  const [reason, setReason] = useState('');
  const setConfirm = (c: Confirm) => {
    setReason('');
    setConfirmState(c);
  };

  const byPc = useMemo(
    () => new Map((sessions.data ?? []).map((s) => [s.pc.id, s])),
    [sessions.data],
  );
  // Har PC uchun eng yaqin kutilayotgan bron (yaqin 24 soat, ro'yxat vaqt bo'yicha saralangan)
  const bookings = useBookings();
  const bookingByPc = useMemo(() => {
    const m = new Map<string, Booking>();
    for (const b of bookings.data ?? []) if (!m.has(b.pcId)) m.set(b.pcId, b);
    return m;
  }, [bookings.data]);

  if (pcs.isPending || zones.isPending) return <Spinner />;
  if (pcs.isError) return <ErrorBox error={pcs.error} onRetry={() => void pcs.refetch()} />;

  const list = pcs.data;
  const count = (s: Pc['status']) => list.filter((p) => p.status === s).length;

  const renderCard = (pc: Pc): ReactNode => (
    <PcCard
      key={pc.id}
      pc={pc}
      session={byPc.get(pc.id)}
      booking={bookingByPc.get(pc.id)}
      now={now}
      hasShift={!!shift.data}
      onOpenCash={() => setCashFor(pc)}
      onEnded={(s) => setEnded({ n: pc.number, s })}
      onConfirm={setConfirm}
    />
  );

  const toggle = (id: string) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /** Tanlangan PC'larga ketma-ket amal: har biri alohida (server har birini tekshiradi va audit'ga yozadi) */
  const runBulk = async (action: BulkAction) => {
    setBulkBusy(true);
    let ok = 0;
    const failed: string[] = [];
    for (const pc of list.filter((p) => selected.has(p.id))) {
      try {
        if (action === 'maintenanceOn' || action === 'maintenanceOff') {
          await api(base + '/pcs/' + pc.id, {
            method: 'PATCH',
            body: { maintenance: action === 'maintenanceOn' },
          });
        } else {
          // Ommaviy o'chirish/qayta yuklash band PC'larni ham qamrab olsin (avval sessiya yopiladi)
          const force = action === 'shutdown' || action === 'reboot';
          await api(base + '/pcs/' + pc.id + '/command', {
            method: 'POST',
            body: force ? { action, force: true } : { action },
          });
        }
        ok++;
      } catch (err) {
        failed.push('#' + pc.number + ': ' + errorText(err));
      }
    }
    await qc.invalidateQueries({ queryKey: clubKey(club.id, 'pcs') });
    setBulkBusy(false);
    setSelected(new Set());
    toast(
      t('bulk.result', { ok, fail: failed.length }) +
        (failed.length ? ' — ' + failed.join('; ') : ''),
      failed.length ? 'error' : 'success',
    );
  };
  const zoneGroups = (zones.data ?? [])
    .map((z) => ({ zone: z, pcs: list.filter((p) => p.zoneId === z.id) }))
    .filter((g) => g.pcs.length > 0);

  return (
    <>
      <PageHeader
        title={t('hall.title')}
        icon={LayoutGrid}
        actions={
          <>
            <div className="border-border flex gap-1 rounded-lg border p-0.5">
              {(['cards', 'map'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setView(v)}
                  className={cn(
                    'rounded-md px-3 py-1 text-sm font-semibold',
                    view === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
                  )}
                >
                  {t(`hall.view.${v}`)}
                </button>
              ))}
            </div>
            {isManager && view === 'cards' && (
              <Button
                size="sm"
                variant={selecting ? 'default' : 'outline'}
                onClick={() => {
                  setSelecting((v) => !v);
                  setSelected(new Set());
                }}
              >
                {selecting ? t('bulk.cancel') : t('bulk.select')}
              </Button>
            )}
          </>
        }
      />
      <GuideBanner />
      {shift.data === null && (
        <div className="border-warning/30 bg-warning/10 text-warning-foreground mb-6 flex items-center gap-3 rounded-xl border px-4 py-3 text-sm">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span className="flex-1">{t('hall.noShift')}</span>
          <Link href="/cash">
            <Button size="sm">{t('cash.openShift')}</Button>
          </Link>
        </div>
      )}
      {list.length === 0 && <Empty>{t('hall.noPcs')}</Empty>}
      <BlockGrid
        page="hall"
        blocks={[
          ...(isManager
            ? [
                {
                  id: 'owner',
                  title: t('owner.title'),
                  span: 12,
                  node: <OwnerOverview inUse={count('IN_USE')} total={list.length} />,
                },
              ]
            : []),
          {
            id: 'stats',
            title: t('hall.stats'),
            span: 12,
            node: (
              <div className="@container">
                <div className="grid grid-cols-2 gap-3 @3xl:grid-cols-4">
                  {STAT_ORDER.map((s) => (
                    <StatTile key={s} status={s} value={count(s)} total={list.length} />
                  ))}
                </div>
                <div className="text-muted-foreground mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                  {(
                    [
                      ['bg-primary', 'pc.status.IN_USE'],
                      ['bg-success', 'pc.status.IDLE'],
                      ['bg-hot', 'hall.legend.ending'],
                      ['bg-warning', 'hall.legend.booked'],
                      ['bg-border', 'pc.status.OFFLINE'],
                    ] as const
                  ).map(([c, k]) => (
                    <span key={k} className="flex items-center gap-1.5">
                      <span className={cn('h-2.5 w-2.5 rounded-sm', c)} />
                      {t(k)}
                    </span>
                  ))}
                </div>
              </div>
            ),
          },
          ...(view === 'map'
            ? [
                {
                  id: 'map',
                  title: t('hall.view.map'),
                  span: 12,
                  node: (
                    <HallMap
                      pcs={list}
                      sessions={byPc}
                      now={now}
                      canEdit={isManager}
                      renderCard={renderCard}
                    />
                  ),
                },
              ]
            : []),
          ...(view === 'map' ? [] : zoneGroups).map(({ zone, pcs: zonePcs }) => ({
            id: 'zone:' + zone.id,
            title: zone.name,
            span: 12,
            node: (
              <section>
                <div className="mb-3 flex items-center gap-3">
                  <h2 className="text-base font-bold">{zone.name}</h2>
                  <Badge>{t('hall.pcsInZone', { n: zonePcs.length })}</Badge>
                  <div className="bg-border h-px flex-1" />
                </div>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">
                  {zonePcs.map((pc) =>
                    selecting ? (
                      <div key={pc.id} className="relative">
                        {renderCard(pc)}
                        <button
                          type="button"
                          aria-pressed={selected.has(pc.id)}
                          aria-label={t('pc.title', { n: pc.number })}
                          onClick={() => toggle(pc.id)}
                          className={cn(
                            'absolute inset-0 z-10 rounded-xl border-2',
                            selected.has(pc.id)
                              ? 'border-primary bg-primary/10'
                              : 'border-transparent bg-white/0 hover:bg-black/5',
                          )}
                        >
                          <span
                            className={cn(
                              'absolute top-2 left-2 grid h-6 w-6 place-items-center rounded-md border-2 text-xs font-bold',
                              selected.has(pc.id)
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-border bg-card',
                            )}
                          >
                            {selected.has(pc.id) ? '✓' : ''}
                          </span>
                        </button>
                      </div>
                    ) : (
                      renderCard(pc)
                    ),
                  )}
                </div>
              </section>
            ),
          })),
        ]}
      />

      {selecting && selected.size > 0 && (
        <div className="border-border bg-card fixed bottom-4 left-1/2 z-30 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-xl border px-4 py-3 shadow-lg">
          <span className="text-sm font-semibold">{t('bulk.selected', { n: selected.size })}</span>
          {(
            [
              ['reboot', t('hall.reboot')],
              ['shutdown', t('hall.powerOff')],
              ['wake', t('hall.powerOn')],
              ['maintenanceOn', t('hall.maintenanceOn')],
              ['maintenanceOff', t('hall.maintenanceOff')],
            ] as const
          ).map(([action, label]) => (
            <Button
              key={action}
              size="sm"
              variant="outline"
              disabled={bulkBusy}
              onClick={() =>
                setConfirm({
                  text: t('bulk.confirm', { action: label, n: selected.size }),
                  danger: action === 'shutdown',
                  run: () => void runBulk(action),
                })
              }
            >
              {label}
            </Button>
          ))}
          <Button size="sm" variant="danger" disabled={bulkBusy} onClick={() => setBulkClose(true)}>
            <CircleStop className="h-4 w-4" />
            {t('bulk.close')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
            {t('bulk.clear')}
          </Button>
        </div>
      )}

      {bulkClose && (
        <BulkCloseDialog
          pcs={list.filter((p) => selected.has(p.id))}
          sessions={byPc}
          now={now}
          onClose={() => setBulkClose(false)}
          onDone={() => setSelected(new Set())}
        />
      )}

      {cashFor && (
        <OpenCashDialog
          pc={cashFor}
          booking={reservedNow(bookingByPc.get(cashFor.id), now)}
          onClose={() => setCashFor(null)}
        />
      )}

      <Dialog
        open={!!ended}
        onClose={() => setEnded(null)}
        title={t('hall.ended')}
        footer={<Button onClick={() => setEnded(null)}>{t('common.close')}</Button>}
      >
        {ended && (
          <div className="flex flex-col gap-1">
            <div className="text-muted-foreground text-sm">
              {t('pc.title', { n: ended.n })} · {t('hall.minutes', { m: ended.s.chargedMinutes })}
            </div>
            <div className="text-2xl font-semibold">
              {ended.s.payMode === 'CASH'
                ? t('hall.collect', { sum: formatSum(ended.s.totalCharged) })
                : t('hall.walletEnded', { sum: formatSum(ended.s.totalCharged) })}
            </div>
          </div>
        )}
      </Dialog>

      <Dialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={t('common.confirm')}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirm(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant={confirm?.danger ? 'danger' : 'default'}
              disabled={!!confirm?.reason && reason.trim().length < 3}
              onClick={() => {
                confirm?.run(confirm.reason ? reason.trim() : undefined);
                setConfirm(null);
              }}
            >
              {t('common.yes')}
            </Button>
          </>
        }
      >
        <p className="text-sm">{confirm?.text}</p>
        {confirm?.reason && (
          <Field className="mt-3" label={t('common.reason')} hint={t('common.reasonHint')}>
            <Input
              autoFocus
              maxLength={200}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        )}
      </Dialog>
    </>
  );
}

/** Bron ushlab turish oynasida (boshlanishiga ±15 daqiqa) bo'lsa — o'sha bron */
const HOLD_MS = 15 * 60_000;
function reservedNow(b: Booking | undefined, now: number): Booking | undefined {
  if (!b) return undefined;
  return Math.abs(Date.parse(b.startsAt) - now) <= HOLD_MS ? b : undefined;
}

function PcCard({
  pc,
  session,
  booking,
  now,
  hasShift,
  onOpenCash,
  onEnded,
  onConfirm,
}: {
  pc: Pc;
  session?: AdminSession;
  booking?: Booking;
  now: number;
  hasShift: boolean;
  onOpenCash: () => void;
  onEnded: (s: AdminSession) => void;
  onConfirm: (c: Confirm) => void;
}) {
  const { isManager, club } = useClub();
  const [menu, setMenu] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const [sessionDialog, setSessionDialog] = useState<SessionDialogMode | null>(null);
  const [appsOpen, setAppsOpen] = useState(false);
  const [shotOpen, setShotOpen] = useState(false);
  const [screenOpen, setScreenOpen] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);
  const n = pc.number;
  const reserved = reservedNow(booking, now);

  type Command = 'lock' | 'unlock' | 'reboot' | 'shutdown' | 'wake';
  const command = useClubMutation<Command | { action: Command; reason?: string; force?: boolean }>(
    (v) => ({ path: `/pcs/${pc.id}/command`, body: typeof v === 'string' ? { action: v } : v }),
    {
      invalidate: ['pcs', 'activeSessions', 'sessions'],
      success: (r, v) =>
        v === 'wake'
          ? t(
              (r as { method?: string } | null)?.method === 'plug'
                ? 'hall.plugCycled'
                : 'hall.wakeSent',
              { n },
            )
          : t('hall.done'),
    },
  );
  const remove = useClubMutation<void>(() => ({ path: `/pcs/${pc.id}`, method: 'DELETE' }), {
    invalidate: ['pcs'],
    success: t('hall.removed', { n }),
  });
  // O'chiq PC'ni yoqish mumkin: Wake-on-LAN (MAC) yoki aqlli rozetka
  const offlineWithMac = pc.status === 'OFFLINE' && (!!pc.macAddress || !!pc.plugDeviceId);
  const issues = pc.status === 'OFFLINE' ? [] : pcIssues(pc.health);
  const maintenance = useClubMutation<boolean>(
    (on) => ({ path: `/pcs/${pc.id}`, method: 'PATCH', body: { maintenance: on } }),
    { invalidate: ['pcs'], success: t('hall.done') },
  );
  const end = useClubMutation<void, AdminSession>(() => ({ path: `/pcs/${pc.id}/session/end` }), {
    invalidate: ['pcs', 'activeSessions', 'sessions', 'shift'],
    onSuccess: (s) => onEnded(s),
  });

  const freeSession = useClubMutation<string>(
    (reason) => ({ path: `/pcs/${pc.id}/free-session`, body: { reason } }),
    { invalidate: ['pcs', 'activeSessions', 'sessions'], success: t('hall.freeOpened', { n }) },
  );
  const pauseResume = useClubMutation<'pause' | 'resume'>(
    (op) => ({ path: `/pcs/${pc.id}/session/${op}` }),
    { invalidate: ['pcs', 'activeSessions', 'sessions'], success: t('hall.done') },
  );
  const paused = !!session?.pausedAt;
  // O'ynalgan vaqt: pauza vaqti hisobga olinmaydi, pauzada to'xtab turadi
  const elapsed = session
    ? ((session.pausedAt ? Date.parse(session.pausedAt) : now) -
        Date.parse(session.startedAt) -
        session.pausedMs) /
      1000
    : 0;
  // Oldindan to'langan vaqt tugashiga 5 daqiqadan kam qoldi — kartochka "shoshilinch" rangda
  const endingSoon =
    !!session?.prepaidMinutes &&
    !paused &&
    session.prepaidMinutes * 60 - elapsed <= ENDING_SOON_SEC;
  const busy =
    command.isPending ||
    maintenance.isPending ||
    end.isPending ||
    pauseResume.isPending ||
    freeSession.isPending ||
    remove.isPending;

  const actions: {
    label: string;
    run: () => void;
    danger?: boolean;
    wake?: boolean;
    icon: LucideIcon;
    color: ActionColor;
    show: boolean;
  }[] = [
    {
      label: t('hall.openCash'),
      icon: Banknote,
      color: 'emerald',
      run: onOpenCash,
      show: pc.status === 'IDLE',
    },
    {
      // O'chirilgan PC: asosiy tugma — Wake-on-LAN bilan yoqish
      label: t('hall.powerOn'),
      icon: Power,
      color: 'green',
      run: () => command.mutate('wake'),
      wake: true,
      show: isManager && offlineWithMac,
    },
    {
      // O'chiq PC: yoqiladi va agent ulanganda naqd sessiya avtomatik ochiladi
      label: t('hall.wakeAndOpen'),
      icon: Zap,
      color: 'sky',
      run: onOpenCash,
      show: offlineWithMac,
    },
    {
      // Bepul (cheksiz): 0 so'm, xodim yopguncha; tarifsiz zonada ham ishlaydi
      label: t('hall.openFree'),
      icon: Gift,
      color: 'pink',
      run: () =>
        onConfirm({
          text: t('hall.openFreeConfirm', { n }),
          reason: true,
          run: (reason) => freeSession.mutate(reason ?? ''),
        }),
      show: isManager && pc.status === 'IDLE',
    },
    {
      label: t('hall.endSession'),
      icon: CircleStop,
      color: 'red',
      run: () => onConfirm({ text: t('hall.endConfirm', { n }), run: () => end.mutate() }),
      show: pc.status === 'IN_USE' && !!session,
    },
    {
      label: paused ? t('hall.resume') : t('hall.pause'),
      icon: paused ? Play : Pause,
      color: paused ? 'green' : 'amber',
      run: () => pauseResume.mutate(paused ? 'resume' : 'pause'),
      show: pc.status === 'IN_USE' && !!session,
    },
    {
      // Mijozga bardan buyurtma: to'lov sessiya turidan (hamyon yoki naqd)
      label: t('hall.writeOrder'),
      icon: ShoppingBag,
      color: 'violet',
      run: () => setOrderOpen(true),
      show: pc.status === 'IN_USE' && !!session,
    },
    {
      label: t('hall.addTime'),
      icon: AlarmClockPlus,
      color: 'sky',
      run: () => setSessionDialog('addTime'),
      show: !!session && session.payMode === 'CASH' && session.prepaidMinutes !== null,
    },
    {
      label: t('hall.freeTime'),
      icon: Gift,
      color: 'pink',
      run: () => setSessionDialog('free'),
      show: isManager && !!session,
    },
    {
      label: t('screen.menu'),
      icon: MonitorPlay,
      color: 'blue',
      run: () => setScreenOpen(true),
      show: isManager && pc.status !== 'OFFLINE',
    },
    {
      label: t('screenshot.menu'),
      icon: Camera,
      color: 'blue',
      run: () => setShotOpen(true),
      show: isManager && pc.status !== 'OFFLINE',
    },
    {
      label: t('programs.menu'),
      icon: AppWindow,
      color: 'violet',
      run: () => setAppsOpen(true),
      show: isManager && pc.status !== 'OFFLINE',
    },
    {
      label: t('hall.penalty'),
      icon: TriangleAlert,
      color: 'orange',
      run: () => setSessionDialog('penalty'),
      show: !!session,
    },
    {
      label: t('hall.forceLock'),
      icon: Lock,
      color: 'red',
      danger: true,
      run: () =>
        onConfirm({
          text: t('hall.forceConfirm', { n }),
          danger: true,
          run: () => command.mutate('lock'),
        }),
      show: isManager && pc.status === 'IN_USE',
    },
    {
      label: t('hall.unlock'),
      icon: LockOpen,
      color: 'amber',
      run: () =>
        onConfirm({
          text: t('hall.unlockConfirm', { n }),
          reason: true,
          run: (reason) => command.mutate({ action: 'unlock', reason: reason ?? '' }),
        }),
      show: isManager && pc.status === 'IDLE',
    },
    {
      label: t('hall.lock'),
      icon: Lock,
      color: 'slate',
      run: () => command.mutate('lock'),
      show: isManager && pc.status === 'MAINTENANCE',
    },
    {
      label: t('hall.maintenanceOn'),
      icon: Wrench,
      color: 'amber',
      run: () => maintenance.mutate(true),
      show: isManager && (pc.status === 'IDLE' || pc.status === 'OFFLINE'),
    },
    {
      label: t('hall.maintenanceOff'),
      icon: Wrench,
      color: 'green',
      run: () => maintenance.mutate(false),
      show: isManager && pc.status === 'MAINTENANCE',
    },
    {
      label: t('hall.reboot'),
      icon: RefreshCw,
      color: 'orange',
      run: () =>
        onConfirm({ text: t('hall.rebootConfirm', { n }), run: () => command.mutate('reboot') }),
      show: isManager && (pc.status === 'IDLE' || pc.status === 'MAINTENANCE'),
    },
    {
      label: t('hall.powerOff'),
      icon: PowerOff,
      color: 'red',
      danger: true,
      run: () =>
        onConfirm({
          text: t('hall.powerOffConfirm', { n }),
          danger: true,
          run: () => command.mutate('shutdown'),
        }),
      show: isManager && (pc.status === 'IDLE' || pc.status === 'MAINTENANCE'),
    },
    {
      // Band PC: avval sessiyani yopib, keyin o'chirish (majburan)
      label: t('hall.powerOffForce'),
      icon: PowerOff,
      color: 'red',
      danger: true,
      run: () =>
        onConfirm({
          text: t('hall.powerOffForceConfirm', { n }),
          danger: true,
          run: () => command.mutate({ action: 'shutdown', force: true }),
        }),
      show: isManager && pc.status === 'IN_USE',
    },
    {
      // Kompyuterni ro'yxatdan butkul o'chirish (band bo'lmasa)
      label: t('hall.remove'),
      icon: Trash2,
      color: 'red',
      danger: true,
      run: () =>
        onConfirm({
          text: t('hall.removeConfirm', { n }),
          danger: true,
          run: () => remove.mutate(),
        }),
      show: isManager && pc.status !== 'IN_USE',
    },
  ];
  const visible = actions.filter((a) => a.show);
  const primary = visible[0];

  return (
    <Card
      className={cn(
        'relative flex flex-col gap-3 p-4 pt-5 transition-shadow hover:shadow-md',
        pc.status === 'IN_USE' &&
          !endingSoon &&
          'border-primary/40 arena:shadow-[0_0_20px_rgba(34,227,255,0.14)]',
        endingSoon && 'border-hot/60 arena:shadow-[0_0_22px_rgba(255,62,165,0.25)]',
        reserved && pc.status !== 'IN_USE' && 'border-warning/50',
      )}
    >
      <div
        className={cn(
          'absolute inset-x-0 top-0 h-1 rounded-t-xl',
          endingSoon
            ? 'bg-hot'
            : reserved && pc.status !== 'IN_USE'
              ? 'bg-warning'
              : statusStyle[pc.status].bar,
        )}
      />
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-3">
          <div
            className={cn(
              'grid h-10 w-10 place-items-center rounded-xl',
              statusStyle[pc.status].tint,
            )}
          >
            <Monitor className="h-5 w-5" />
          </div>
          <div>
            <div className="text-lg leading-tight font-bold">{t('pc.title', { n })}</div>
            {!pc.hasAgent && <div className="text-muted-foreground text-xs">{t('pc.noAgent')}</div>}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Badge tone={statusTone[pc.status]}>{t(`pc.status.${pc.status}`)}</Badge>
          {pc.hasAgent && pc.online === false && pc.status !== 'OFFLINE' && (
            <Badge tone="red">{t('pc.agentDisconnected')}</Badge>
          )}
        </div>
      </div>

      {issues.length > 0 && (
        <div className="border-danger/30 bg-danger/5 flex flex-wrap items-center gap-1.5 rounded-lg border px-2.5 py-1.5">
          <AlertTriangle className="text-danger h-3.5 w-3.5 shrink-0" />
          {issues.map((i) => (
            <span key={i} className="text-danger text-xs font-semibold">
              {t(`issue.${i}`)}
            </span>
          ))}
        </div>
      )}

      {booking && (
        <div
          className={cn(
            'flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium',
            reserved
              ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300'
              : 'bg-muted text-muted-foreground',
          )}
        >
          <CalendarClock className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            {t(reserved ? 'hall.reserved' : 'hall.bookedAt', {
              time: clubHm(booking.startsAt, club.timezone),
              name: booking.user?.firstName ?? booking.customerName ?? '',
            })}
          </span>
        </div>
      )}
      {session ? (
        <div className="flex flex-col gap-1 text-sm">
          <div className="flex items-center justify-between">
            <span className="truncate font-medium">
              {session.isFree
                ? t('hall.free')
                : session.payMode === 'CASH'
                  ? t('hall.cash')
                  : (session.user?.firstName ?? session.user?.phone ?? t('hall.wallet'))}
            </span>
            <span className="tabular text-muted-foreground flex items-center gap-1.5">
              {paused && <Badge tone="amber">{t('hall.paused')}</Badge>}
              {endingSoon && (
                <span className="text-hot text-xs font-bold">{t('hall.endingSoon')}</span>
              )}
              {formatElapsed(elapsed)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">
              {session.payMode === 'CASH' ? t('hall.toPay') : t('hall.charged')}
            </span>
            <span className="tabular font-semibold">{formatSum(session.totalCharged)}</span>
          </div>
          {(session.freeMinutes > 0 || session.penaltyTotal !== '0') && (
            <div className="text-muted-foreground text-xs">
              {session.freeMinutes > 0 && t('hall.freeGiven', { m: session.freeMinutes })}
              {session.freeMinutes > 0 && session.penaltyTotal !== '0' && ' · '}
              {session.penaltyTotal !== '0' &&
                t('hall.penaltyGiven', { sum: formatSum(session.penaltyTotal) })}
            </div>
          )}
          {session.isFree ? (
            <div className="text-xs font-medium text-pink-600 dark:text-pink-400">
              {t('hall.freeSession')}
            </div>
          ) : session.packageName ? (
            <div className="text-xs font-medium text-violet-600 dark:text-violet-400">
              {t('hall.packageSession', { name: session.packageName })}
            </div>
          ) : (
            session.payMode === 'CASH' && (
              <div className="text-muted-foreground text-xs">
                {session.prepaidAmount
                  ? t('hall.prepaidAmount', {
                      sum: formatSum(session.prepaidAmount),
                      m: formatMinutes(session.prepaidMinutes ?? 0),
                    })
                  : session.prepaidMinutes
                    ? t('hall.prepaid', { m: formatMinutes(session.prepaidMinutes) })
                    : t('hall.untilExit')}
              </div>
            )
          )}
        </div>
      ) : (
        <div className="text-muted-foreground min-h-[3.25rem] text-sm">
          {pc.status === 'IN_USE' ? t('common.loading') : null}
        </div>
      )}

      {isManager && pc.status === 'OFFLINE' && !pc.macAddress && (
        <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
          <PowerOff className="h-3.5 w-3.5 shrink-0 text-amber-500" />
          {t('hall.noMacWake')}
        </p>
      )}
      {visible.length > 0 && (
        <div className="relative flex gap-2">
          {primary && (
            <Button
              size="sm"
              variant={primary.color}
              className="flex-1"
              disabled={
                busy ||
                ((primary.label === t('hall.openCash') ||
                  primary.label === t('hall.wakeAndOpen')) &&
                  !hasShift)
              }
              loading={busy}
              onClick={primary.run}
            >
              <primary.icon className="h-4 w-4" />
              {primary.label}
            </Button>
          )}
          {visible.length > 1 && (
            <Button
              ref={menuBtn}
              size="icon"
              variant="outline"
              aria-label={t('common.more')}
              aria-expanded={menu}
              onClick={() => setMenu((v) => !v)}
            >
              <MoreVertical className="h-4 w-4" />
            </Button>
          )}
          {menu && (
            <FloatingMenu anchor={menuBtn} onClose={() => setMenu(false)}>
              {visible.slice(1).map((a) => (
                <button
                  key={a.label}
                  type="button"
                  className={cn(
                    'hover:bg-muted flex w-full items-center gap-2.5 px-2.5 py-1.5 text-left text-sm',
                    a.danger && 'text-danger',
                  )}
                  onClick={() => {
                    setMenu(false);
                    a.run();
                  }}
                >
                  <span
                    className={cn(
                      'grid h-7 w-7 shrink-0 place-items-center rounded-md text-white shadow-sm',
                      actionChip[a.color],
                    )}
                  >
                    <a.icon className="h-4 w-4" />
                  </span>
                  {a.label}
                </button>
              ))}
            </FloatingMenu>
          )}
        </div>
      )}
      {shotOpen && (
        <ScreenshotDialog
          pcId={pc.id}
          n={n}
          onClose={() => setShotOpen(false)}
          onRemote={() => {
            setShotOpen(false);
            setScreenOpen(true);
          }}
        />
      )}
      {screenOpen && <RemoteScreenDialog pcId={pc.id} n={n} onClose={() => setScreenOpen(false)} />}
      {orderOpen && session && (
        <PcOrderDialog pc={pc} session={session} onClose={() => setOrderOpen(false)} />
      )}
      {appsOpen && <PcAppsDialog pcId={pc.id} n={n} onClose={() => setAppsOpen(false)} />}
      {sessionDialog && session && (
        <SessionActionDialog
          mode={sessionDialog}
          pcId={pc.id}
          n={n}
          onClose={() => setSessionDialog(null)}
        />
      )}
    </Card>
  );
}

type CashMode = 'amount' | 'minutes' | 'package' | 'open';

function OpenCashDialog({
  pc,
  booking,
  onClose,
}: {
  pc: Pc;
  booking?: Booking;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<CashMode>('amount');
  const [minutes, setMinutes] = useState('');
  const [amount, setAmount] = useState('');
  const packages = usePackages();
  const zonePackages = (packages.data ?? []).filter((p) => p.zoneId === pc.zoneId && p.isActive);
  const [packageId, setPackageId] = useState<string | null>(null);
  const minuteValue = minutes.trim() === '' ? undefined : Number(minutes);
  const amountTiyin = amount.trim() === '' ? null : sumInputToTiyin(amount);
  const invalid =
    mode === 'minutes'
      ? minuteValue === undefined ||
        !Number.isInteger(minuteValue) ||
        minuteValue < 1 ||
        minuteValue > 1440
      : mode === 'amount'
        ? amountTiyin === null || BigInt(amountTiyin) <= 0n
        : mode === 'package'
          ? packageId === null
          : false;
  const open = useClubMutation<void, { pending?: boolean }>(
    () => ({
      path: `/pcs/${pc.id}/cash-session`,
      body: {
        ...(mode === 'minutes'
          ? { prepaidMinutes: minuteValue }
          : mode === 'amount'
            ? { prepaidAmount: amountTiyin }
            : mode === 'package'
              ? { packageId }
              : {}),
        // Band qilingan PC faqat shu bron bo'yicha ochiladi
        ...(booking && { bookingId: booking.id }),
      },
    }),
    {
      invalidate: ['pcs', 'activeSessions', 'sessions', 'bookings'],
      success: (r) => (r.pending ? t('hall.wakingOpen', { n: pc.number }) : t('hall.done')),
      onSuccess: onClose,
    },
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('hall.openCashTitle', { n: pc.number })}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={invalid} loading={open.isPending} onClick={() => open.mutate()}>
            {t('hall.open')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {booking && (
          <div className="rounded-lg bg-violet-500/12 px-3 py-2 text-sm text-violet-700 dark:text-violet-300">
            {t('hall.openForBooking', {
              name: booking.user?.firstName ?? booking.customerName ?? '',
            })}
          </div>
        )}
        <div className="border-border grid grid-cols-4 gap-1 rounded-xl border p-1">
          {(['amount', 'minutes', 'package', 'open'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={cn(
                'truncate rounded-lg px-1 py-1.5 text-xs font-semibold transition-colors sm:text-sm',
                mode === m
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t(`hall.cashMode.${m}`)}
            </button>
          ))}
        </div>
        {mode === 'amount' && (
          <Field label={t('hall.prepaidAmountLabel')} hint={t('hall.prepaidAmountHint')}>
            <Input
              inputMode="decimal"
              autoFocus
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="5000"
            />
          </Field>
        )}
        {mode === 'minutes' && (
          <Field label={t('hall.prepaidLabel')} hint={t('hall.prepaidHint')}>
            <Input
              inputMode="numeric"
              autoFocus
              value={minutes}
              onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ''))}
              placeholder="60"
            />
          </Field>
        )}
        {mode === 'package' &&
          (zonePackages.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t('hall.noPackages')}</p>
          ) : (
            <div className="flex flex-col gap-2">
              {zonePackages.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPackageId(p.id)}
                  className={cn(
                    'flex items-center justify-between rounded-xl border px-3 py-2.5 text-left text-sm transition-colors',
                    packageId === p.id
                      ? 'border-primary bg-primary/8'
                      : 'border-border hover:bg-muted',
                  )}
                >
                  <span>
                    <span className="block font-semibold">{p.name}</span>
                    <span className="text-muted-foreground text-xs">{packageLength(p)}</span>
                  </span>
                  <span className="tabular font-bold">{formatSum(p.price)}</span>
                </button>
              ))}
              <p className="text-muted-foreground text-xs">{t('hall.packageHint')}</p>
            </div>
          ))}
        {mode === 'open' && <p className="text-muted-foreground text-sm">{t('hall.untilExit')}</p>}
      </div>
    </Dialog>
  );
}

type SessionDialogMode = 'addTime' | 'free' | 'penalty';

/** Faol sessiya amali: vaqt qo'shish (daqiqa/summa), bepul daqiqa yoki qo'shimcha to'lov (sabab bilan). */
function SessionActionDialog({
  mode,
  pcId,
  n,
  onClose,
}: {
  mode: SessionDialogMode;
  pcId: string;
  n: number;
  onClose: () => void;
}) {
  const [bySum, setBySum] = useState(false);
  const [minutes, setMinutes] = useState('');
  const [sum, setSum] = useState('');
  const [reason, setReason] = useState('');
  const m = Number(minutes);
  const tiyin = sumInputToTiyin(sum);
  const minutesOk = /^\d{1,4}$/.test(minutes) && m >= 1 && m <= (mode === 'free' ? 600 : 1440);
  const reasonOk = mode === 'addTime' || reason.trim().length >= 3;
  const valid =
    reasonOk && (mode === 'penalty' || (mode === 'addTime' && bySum) ? !!tiyin : minutesOk);
  const run = useClubMutation<void>(
    () => {
      if (mode === 'addTime') {
        return {
          path: `/pcs/${pcId}/session/add-time`,
          body: bySum ? { amount: tiyin } : { minutes: m },
        };
      }
      if (mode === 'free') {
        return {
          path: `/pcs/${pcId}/session/free-time`,
          body: { minutes: m, reason: reason.trim() },
        };
      }
      return {
        path: `/pcs/${pcId}/session/penalty`,
        body: { amount: tiyin, reason: reason.trim() },
      };
    },
    {
      invalidate: ['pcs', 'activeSessions', 'sessions'],
      success: t('hall.done'),
      onSuccess: onClose,
    },
  );
  const title =
    mode === 'addTime'
      ? t('hall.addTimeTitle', { n })
      : mode === 'free'
        ? t('hall.freeTimeTitle', { n })
        : t('hall.penaltyTitle', { n });
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!valid} loading={run.isPending} onClick={() => run.mutate()}>
            {t('common.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {mode === 'addTime' && (
          <div className="border-border grid grid-cols-2 gap-1 rounded-xl border p-1">
            {[false, true].map((v) => (
              <button
                key={String(v)}
                type="button"
                onClick={() => setBySum(v)}
                className={cn(
                  'rounded-lg py-1.5 text-sm font-semibold',
                  bySum === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
                )}
              >
                {v ? t('hall.bySum') : t('hall.byMinutes')}
              </button>
            ))}
          </div>
        )}
        {mode === 'penalty' || (mode === 'addTime' && bySum) ? (
          <Field
            label={mode === 'penalty' ? t('hall.penaltySum') : t('hall.addSum')}
            error={sum && !tiyin ? t('common.invalidSum') : null}
          >
            <Input
              autoFocus
              inputMode="decimal"
              value={sum}
              onChange={(e) => setSum(e.target.value)}
            />
          </Field>
        ) : (
          <Field
            label={t('hall.minutesLabel')}
            hint={mode === 'free' ? t('hall.freeHint') : undefined}
          >
            <Input
              autoFocus
              inputMode="numeric"
              value={minutes}
              onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ''))}
            />
          </Field>
        )}
        {mode !== 'addTime' && (
          <Field label={t('common.reason')} hint={t('common.reasonHint')}>
            <Input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
      </div>
    </Dialog>
  );
}

/** Karta menyusi: portal + fixed — sahifa/karta chetidan chiqmaydi, pastda joy bo'lmasa yuqoriga ochiladi. */
function FloatingMenu({
  anchor,
  onClose,
  children,
}: {
  anchor: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);

  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.current?.getBoundingClientRect();
      const el = box.current;
      if (!a || !el) return;
      const m = 8;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const h = el.scrollHeight;
      const w = el.offsetWidth;
      const below = vh - a.bottom - m * 2;
      const above = a.top - m * 2;
      const up = h > below && above > below;
      const maxHeight = Math.max(120, up ? above : below);
      const top = up ? Math.max(m, a.top - m / 2 - Math.min(h, maxHeight)) : a.bottom + m / 2;
      const left = Math.min(Math.max(m, a.right - w), vw - w - m);
      setPos({ top, left, maxHeight });
    };
    place();
    const close = () => closeRef.current();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    // Menyuning o'zi ichidagi scroll uni yopmasin.
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && box.current?.contains(e.target)) return;
      close();
    };
    window.addEventListener('resize', close);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [anchor]);

  if (typeof document === 'undefined') return null;
  return createPortal(
    <>
      <button
        type="button"
        className="fixed inset-0 z-40 cursor-default"
        aria-label={t('common.close')}
        onClick={onClose}
      />
      <div
        ref={box}
        role="menu"
        className="border-border bg-card fixed z-50 w-60 overflow-y-auto overscroll-contain rounded-lg border py-1 shadow-lg"
        style={
          pos
            ? { top: pos.top, left: pos.left, maxHeight: pos.maxHeight }
            : { top: 0, left: 0, visibility: 'hidden' }
        }
      >
        {children}
      </div>
    </>,
    document.body,
  );
}
