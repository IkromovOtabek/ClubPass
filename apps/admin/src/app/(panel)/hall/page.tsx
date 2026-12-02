'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { MoreVertical } from 'lucide-react';
import { useClub } from '@/lib/club';
import { formatElapsed, formatMinutes, formatSum } from '@/lib/money';
import { useActiveSessions, useClubMutation, usePcs, useShift, useZones } from '@/lib/queries';
import type { AdminSession, Pc } from '@/lib/types';
import { cn } from '@/lib/cn';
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

type Confirm = { text: string; danger?: boolean; run: () => void } | null;

export default function HallPage() {
  const pcs = usePcs();
  const zones = useZones();
  const sessions = useActiveSessions();
  const shift = useShift();
  const now = useNow();
  const [cashFor, setCashFor] = useState<Pc | null>(null);
  const [ended, setEnded] = useState<{ n: number; s: AdminSession } | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);

  const byPc = useMemo(
    () => new Map((sessions.data ?? []).map((s) => [s.pc.id, s])),
    [sessions.data],
  );

  if (pcs.isPending || zones.isPending) return <Spinner />;
  if (pcs.isError) return <ErrorBox error={pcs.error} onRetry={() => void pcs.refetch()} />;

  const list = pcs.data;
  const count = (s: Pc['status']) => list.filter((p) => p.status === s).length;
  const zoneGroups = (zones.data ?? [])
    .map((z) => ({ zone: z, pcs: list.filter((p) => p.zoneId === z.id) }))
    .filter((g) => g.pcs.length > 0);

  return (
    <>
      <PageHeader
        title={t('hall.title')}
        actions={
          <span className="text-muted-foreground text-sm">
            {t('hall.summary', {
              busy: count('IN_USE'),
              idle: count('IDLE'),
              offline: count('OFFLINE'),
            })}
          </span>
        }
      />
      {shift.data === null && (
        <div className="border-warning/40 bg-warning/10 text-warning-foreground mb-4 rounded-md border px-4 py-2 text-sm">
          {t('hall.noShift')}{' '}
          <Link href="/cash" className="font-medium underline">
            {t('cash.openShift')}
          </Link>
        </div>
      )}
      {list.length === 0 && <Empty>{t('hall.noPcs')}</Empty>}
      {zoneGroups.map(({ zone, pcs: zonePcs }) => (
        <section key={zone.id} className="mb-6">
          <h2 className="text-muted-foreground mb-2 text-sm font-medium">{zone.name}</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {zonePcs.map((pc) => (
              <PcCard
                key={pc.id}
                pc={pc}
                session={byPc.get(pc.id)}
                now={now}
                hasShift={!!shift.data}
                onOpenCash={() => setCashFor(pc)}
                onEnded={(s) => setEnded({ n: pc.number, s })}
                onConfirm={setConfirm}
              />
            ))}
          </div>
        </section>
      ))}

      {cashFor && <OpenCashDialog pc={cashFor} onClose={() => setCashFor(null)} />}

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
              onClick={() => {
                confirm?.run();
                setConfirm(null);
              }}
            >
              {t('common.yes')}
            </Button>
          </>
        }
      >
        <p className="text-sm">{confirm?.text}</p>
      </Dialog>
    </>
  );
}

function PcCard({
  pc,
  session,
  now,
  hasShift,
  onOpenCash,
  onEnded,
  onConfirm,
}: {
  pc: Pc;
  session?: AdminSession;
  now: number;
  hasShift: boolean;
  onOpenCash: () => void;
  onEnded: (s: AdminSession) => void;
  onConfirm: (c: Confirm) => void;
}) {
  const { isManager } = useClub();
  const [menu, setMenu] = useState(false);
  const n = pc.number;

  const command = useClubMutation<'lock' | 'unlock' | 'reboot'>(
    (action) => ({ path: `/pcs/${pc.id}/command`, body: { action } }),
    { invalidate: ['pcs', 'activeSessions', 'sessions'], success: t('hall.done') },
  );
  const maintenance = useClubMutation<boolean>(
    (on) => ({ path: `/pcs/${pc.id}`, method: 'PATCH', body: { maintenance: on } }),
    { invalidate: ['pcs'], success: t('hall.done') },
  );
  const end = useClubMutation<void, AdminSession>(() => ({ path: `/pcs/${pc.id}/session/end` }), {
    invalidate: ['pcs', 'activeSessions', 'sessions', 'shift'],
    onSuccess: (s) => onEnded(s),
  });

  const elapsed = session ? (now - Date.parse(session.startedAt)) / 1000 : 0;
  const busy = command.isPending || maintenance.isPending || end.isPending;

  const actions: { label: string; run: () => void; danger?: boolean; show: boolean }[] = [
    {
      label: t('hall.openCash'),
      run: onOpenCash,
      show: pc.status === 'IDLE',
    },
    {
      label: t('hall.endSession'),
      run: () => onConfirm({ text: t('hall.endConfirm', { n }), run: () => end.mutate() }),
      show: pc.status === 'IN_USE' && !!session,
    },
    {
      label: t('hall.forceLock'),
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
      run: () =>
        onConfirm({ text: t('hall.unlockConfirm', { n }), run: () => command.mutate('unlock') }),
      show: isManager && pc.status === 'IDLE',
    },
    {
      label: t('hall.lock'),
      run: () => command.mutate('lock'),
      show: isManager && pc.status === 'MAINTENANCE',
    },
    {
      label: t('hall.maintenanceOn'),
      run: () => maintenance.mutate(true),
      show: isManager && (pc.status === 'IDLE' || pc.status === 'OFFLINE'),
    },
    {
      label: t('hall.maintenanceOff'),
      run: () => maintenance.mutate(false),
      show: isManager && pc.status === 'MAINTENANCE',
    },
    {
      label: t('hall.reboot'),
      run: () =>
        onConfirm({ text: t('hall.rebootConfirm', { n }), run: () => command.mutate('reboot') }),
      show: isManager && (pc.status === 'IDLE' || pc.status === 'MAINTENANCE'),
    },
  ];
  const visible = actions.filter((a) => a.show);
  const primary = visible[0];

  return (
    <Card
      className={cn(
        'flex flex-col gap-3 p-4',
        pc.status === 'IN_USE' && 'border-primary/50 ring-primary/10 ring-4',
        pc.status === 'OFFLINE' && 'bg-muted/40',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-lg font-semibold">{t('pc.title', { n })}</div>
          {!pc.hasAgent && <div className="text-muted-foreground text-xs">{t('pc.noAgent')}</div>}
        </div>
        <Badge tone={statusTone[pc.status]}>{t(`pc.status.${pc.status}`)}</Badge>
      </div>

      {session ? (
        <div className="flex flex-col gap-1 text-sm">
          <div className="flex items-center justify-between">
            <span className="truncate font-medium">
              {session.payMode === 'CASH'
                ? t('hall.cash')
                : (session.user?.firstName ?? session.user?.phone ?? t('hall.wallet'))}
            </span>
            <span className="tabular text-muted-foreground">{formatElapsed(elapsed)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">
              {session.payMode === 'CASH' ? t('hall.toPay') : t('hall.charged')}
            </span>
            <span className="tabular font-semibold">{formatSum(session.totalCharged)}</span>
          </div>
          {session.payMode === 'CASH' && (
            <div className="text-muted-foreground text-xs">
              {session.prepaidMinutes
                ? t('hall.prepaid', { m: formatMinutes(session.prepaidMinutes) })
                : t('hall.untilExit')}
            </div>
          )}
        </div>
      ) : (
        <div className="text-muted-foreground min-h-[3.25rem] text-sm">
          {pc.status === 'IN_USE' ? t('common.loading') : null}
        </div>
      )}

      {visible.length > 0 && (
        <div className="relative flex gap-2">
          {primary && (
            <Button
              size="sm"
              className="flex-1"
              variant={primary.danger ? 'danger' : pc.status === 'IDLE' ? 'default' : 'outline'}
              disabled={busy || (primary.label === t('hall.openCash') && !hasShift)}
              loading={busy}
              onClick={primary.run}
            >
              {primary.label}
            </Button>
          )}
          {visible.length > 1 && (
            <Button
              size="icon"
              variant="outline"
              aria-label={t('common.more')}
              onClick={() => setMenu((v) => !v)}
            >
              <MoreVertical className="h-4 w-4" />
            </Button>
          )}
          {menu && (
            <>
              <button
                type="button"
                className="fixed inset-0 z-10 cursor-default"
                aria-label={t('common.close')}
                onClick={() => setMenu(false)}
              />
              <div className="border-border bg-card absolute top-9 right-0 z-20 w-56 rounded-md border py-1 shadow-lg">
                {visible.slice(1).map((a) => (
                  <button
                    key={a.label}
                    type="button"
                    className={cn(
                      'hover:bg-muted w-full px-3 py-2 text-left text-sm',
                      a.danger && 'text-danger',
                    )}
                    onClick={() => {
                      setMenu(false);
                      a.run();
                    }}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </Card>
  );
}

function OpenCashDialog({ pc, onClose }: { pc: Pc; onClose: () => void }) {
  const [minutes, setMinutes] = useState('');
  const value = minutes.trim() === '' ? undefined : Number(minutes);
  const invalid = value !== undefined && (!Number.isInteger(value) || value < 1 || value > 1440);
  const open = useClubMutation<void>(
    () => ({
      path: `/pcs/${pc.id}/cash-session`,
      body: value === undefined ? {} : { prepaidMinutes: value },
    }),
    {
      invalidate: ['pcs', 'activeSessions', 'sessions'],
      success: t('hall.done'),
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
      <Field label={t('hall.prepaidLabel')} hint={t('hall.prepaidHint')}>
        <Input
          inputMode="numeric"
          autoFocus
          value={minutes}
          onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ''))}
          placeholder="60"
        />
      </Field>
    </Dialog>
  );
}
