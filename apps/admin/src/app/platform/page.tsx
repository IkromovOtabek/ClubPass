'use client';

import { useState, type FormEvent } from 'react';
import { Activity, Building2, Monitor, Percent, Plus, Search, Settings2, TrendingUp } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '@/lib/api';
import { accessTone } from '@/lib/access';
import { formatSum } from '@/lib/money';
import type { ClubAccessState, ClubStatus, PlatformClub, PlatformStats } from '@/lib/types';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import { useToast } from '@/components/toast';
import { WalletFinance } from './wallet-finance';
import { CreateClubDialog } from './create-club';
import {
  Badge,
  Button,
  Card,
  Dialog,
  Empty,
  ErrorBox,
  Field,
  Input,
  Select,
  Spinner,
  StatCard,
} from '@/components/ui';

const DAY = 86_400_000;
const EXTEND_DAYS = 7;
const FILTERS: (ClubAccessState | '')[] = ['', 'ACTIVE', 'TRIAL', 'TRIAL_EXPIRED', 'SUSPENDED'];

type Patch = Partial<{
  status: ClubStatus;
  trialEndsAt: string | null;
  commissionBps: number;
  platformNote: string | null;
}>;

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}

export default function PlatformPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<ClubAccessState | ''>('');
  const [edit, setEdit] = useState<PlatformClub | null>(null);
  const [confirm, setConfirm] = useState<PlatformClub | null>(null);
  const [creating, setCreating] = useState(false);

  const stats = useQuery({
    queryKey: ['platform', 'stats'],
    queryFn: () => api<PlatformStats>('/platform/stats'),
    refetchInterval: 60_000,
  });
  const clubs = useQuery({
    queryKey: ['platform', 'clubs', q.trim(), status],
    queryFn: () => api<PlatformClub[]>('/platform/clubs', { query: { q: q.trim(), status } }),
    placeholderData: (prev) => prev,
  });

  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Patch }) =>
      api<PlatformClub>('/platform/clubs/' + id, { method: 'PATCH', body }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['platform'] });
      toast(t('platform.updated'));
      setEdit(null);
      setConfirm(null);
    },
    onError: (err) => toast(errorText(err), 'error'),
  });

  const extend = (c: PlatformClub) => {
    const base = Math.max(Date.now(), c.trialEndsAt ? new Date(c.trialEndsAt).getTime() : 0);
    update.mutate({
      id: c.id,
      body: { status: 'TRIAL', trialEndsAt: new Date(base + EXTEND_DAYS * DAY).toISOString() },
    });
  };

  const s = stats.data;
  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">{t('platform.title')}</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {t('platform.subtitle', { days: s?.windowDays ?? 30 })}
          </p>
        </div>
        <Button onClick={() => setCreating(true)}>
          <Plus className="h-4 w-4" />
          {t('platform.addClub')}
        </Button>
      </div>

      {stats.isError ? (
        <ErrorBox error={stats.error} onRetry={() => void stats.refetch()} />
      ) : (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <StatCard
            icon={Building2}
            tone="amber"
            label={t('platform.clubs')}
            value={s?.clubs.total ?? '—'}
            hint={
              s &&
              t('platform.clubsHint', {
                active: s.clubs.ACTIVE,
                trial: s.clubs.TRIAL,
                blocked: s.clubs.TRIAL_EXPIRED + s.clubs.SUSPENDED,
              })
            }
          />
          <StatCard
            icon={Monitor}
            tone="violet"
            label={t('platform.pcs')}
            value={s?.pcs.total ?? '—'}
            hint={s && t('platform.pcsHint', { online: s.pcs.online })}
          />
          <StatCard
            icon={Activity}
            tone="sky"
            label={t('platform.activeSessions')}
            value={s?.activeSessions ?? '—'}
          />
          <StatCard
            icon={TrendingUp}
            tone="success"
            label={t('platform.revenue')}
            value={s ? formatSum(s.revenue) : '—'}
          />
          <StatCard
            icon={Percent}
            tone="warning"
            label={t('platform.commission')}
            value={s ? formatSum(s.commission) : '—'}
          />
        </div>
      )}

      <Card className="overflow-hidden">
        <div className="border-border flex flex-wrap items-center gap-3 border-b p-4">
          <div className="relative w-full max-w-xs">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <Input
              className="pl-9"
              placeholder={t('platform.search')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f || 'all'}
                type="button"
                onClick={() => setStatus(f)}
                className={cn(
                  'rounded-full px-3 py-1 text-xs font-semibold transition-colors',
                  status === f
                    ? 'bg-primary text-white'
                    : 'bg-muted text-muted-foreground hover:text-foreground',
                )}
              >
                {f ? t(`access.${f}`) : t('common.all')}
              </button>
            ))}
          </div>
        </div>

        {clubs.isPending ? (
          <Spinner className="h-40" />
        ) : clubs.isError ? (
          <div className="p-4">
            <ErrorBox error={clubs.error} onRetry={() => void clubs.refetch()} />
          </div>
        ) : clubs.data.length === 0 ? (
          <Empty>{t('common.empty')}</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="text-muted-foreground bg-muted/40 text-left text-xs">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">{t('platform.colClub')}</th>
                  <th className="px-4 py-2.5 font-semibold">{t('platform.colOwner')}</th>
                  <th className="px-4 py-2.5 font-semibold">{t('platform.colState')}</th>
                  <th className="px-4 py-2.5 text-right font-semibold">{t('platform.colPcs')}</th>
                  <th className="px-4 py-2.5 text-right font-semibold">
                    {t('platform.colRevenue')}
                  </th>
                  <th className="px-4 py-2.5 text-right font-semibold">
                    {t('platform.colCommission')}
                  </th>
                  <th className="px-4 py-2.5 text-right font-semibold">
                    {t('platform.colActions')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-border divide-y">
                {clubs.data.map((c) => (
                  <tr key={c.id} className="hover:bg-muted/30">
                    <td className="px-4 py-3">
                      <div className="font-semibold">{c.name}</div>
                      <div className="text-muted-foreground text-xs">
                        {c.address ?? '—'} ·{' '}
                        {t('platform.registered', { date: formatDate(c.createdAt) })}
                      </div>
                      {c.platformNote && (
                        <div className="text-warning-foreground mt-0.5 text-xs italic">
                          {c.platformNote}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium">{c.owner.firstName ?? '—'}</div>
                      <div className="text-muted-foreground text-xs">
                        {c.owner.login} {c.contactPhone && '· ' + c.contactPhone}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={accessTone[c.accessState]}>{t(`access.${c.accessState}`)}</Badge>
                      {c.status === 'TRIAL' && c.trialEndsAt && (
                        <div className="text-muted-foreground mt-1 text-xs">
                          {t('platform.trialUntil', { date: formatDate(c.trialEndsAt) })}
                        </div>
                      )}
                    </td>
                    <td className="tabular px-4 py-3 text-right">
                      {c.stats.pcs.online}/{c.stats.pcs.total}
                    </td>
                    <td className="tabular px-4 py-3 text-right font-medium">
                      {formatSum(c.stats.revenue)}
                    </td>
                    <td className="tabular px-4 py-3 text-right">
                      {formatSum(c.commission)}
                      <div className="text-muted-foreground text-xs">{c.commissionBps / 100}%</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1.5">
                        {c.accessState !== 'ACTIVE' && (
                          <Button
                            size="sm"
                            variant="success"
                            disabled={update.isPending}
                            onClick={() => update.mutate({ id: c.id, body: { status: 'ACTIVE' } })}
                          >
                            {t('platform.activate')}
                          </Button>
                        )}
                        {(c.accessState === 'TRIAL' || c.accessState === 'TRIAL_EXPIRED') && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={update.isPending}
                            onClick={() => extend(c)}
                          >
                            {t('platform.extend', { days: EXTEND_DAYS })}
                          </Button>
                        )}
                        {c.status !== 'SUSPENDED' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-danger"
                            onClick={() => setConfirm(c)}
                          >
                            {t('platform.suspend')}
                          </Button>
                        )}
                        <Button
                          size="icon"
                          variant="slate"
                          aria-label={t('platform.edit')}
                          title={t('platform.edit')}
                          onClick={() => setEdit(c)}
                        >
                          <Settings2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Dialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={t('platform.suspend')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={update.isPending}
              onClick={() =>
                confirm && update.mutate({ id: confirm.id, body: { status: 'SUSPENDED' } })
              }
            >
              {t('platform.suspend')}
            </Button>
          </>
        }
      >
        <p className="text-sm">{confirm && t('platform.suspendConfirm', { name: confirm.name })}</p>
      </Dialog>

      {creating && <CreateClubDialog onClose={() => setCreating(false)} />}

      {edit && (
        <EditDialog
          club={edit}
          busy={update.isPending}
          onClose={() => setEdit(null)}
          onSave={(body) => update.mutate({ id: edit.id, body })}
        />
      )}
    </div>
  );
}

function EditDialog({
  club,
  busy,
  onClose,
  onSave,
}: {
  club: PlatformClub;
  busy: boolean;
  onClose: () => void;
  onSave: (body: Patch) => void;
}) {
  const [status, setStatus] = useState<ClubStatus>(club.status);
  const [trialEnds, setTrialEnds] = useState(club.trialEndsAt?.slice(0, 10) ?? '');
  const [pct, setPct] = useState(String(club.commissionBps / 100));
  const [note, setNote] = useState(club.platformNote ?? '');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const bps = Math.round(Number(pct.replace(',', '.')) * 100);
    onSave({
      status,
      // Sana kun oxirigacha amal qiladi (brauzer vaqti)
      trialEndsAt: trialEnds ? new Date(trialEnds + 'T23:59:59').toISOString() : null,
      commissionBps: Number.isFinite(bps) ? Math.min(5000, Math.max(0, bps)) : club.commissionBps,
      platformNote: note.trim() || null,
    });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('platform.editTitle', { name: club.name })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="platform-edit" loading={busy}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="platform-edit" onSubmit={submit} className="flex flex-col gap-4">
        <Field label={t('platform.status')}>
          <Select value={status} onChange={(e) => setStatus(e.target.value as ClubStatus)}>
            {(['TRIAL', 'ACTIVE', 'SUSPENDED'] as const).map((s) => (
              <option key={s} value={s}>
                {t(`access.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
        {status === 'TRIAL' && (
          <Field label={t('platform.trialEnds')}>
            <Input type="date" value={trialEnds} onChange={(e) => setTrialEnds(e.target.value)} />
          </Field>
        )}
        <Field label={t('platform.commissionPct')} hint={t('platform.commissionHint')}>
          <Input inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} />
        </Field>
        <Field label={t('platform.note')}>
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </Field>
      </form>
      <WalletFinance club={club} />
    </Dialog>
  );
}
