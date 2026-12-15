'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowLeft,
  Building2,
  History,
  Info,
  KeyRound,
  LogOut,
  Monitor,
  Percent,
  ShieldOff,
  TrendingUp,
  Unlock,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { api, errorText } from '@/lib/api';
import { accessTone } from '@/lib/access';
import { formatSum } from '@/lib/money';
import type {
  ClubStatus,
  PlatformClubDetail,
  PlatformSecurityAction,
  PlatformStaffView,
} from '@/lib/types';
import { t } from '@/i18n';
import { useToast } from '@/components/toast';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Dialog,
  ErrorBox,
  Field,
  Input,
  Spinner,
  StatCard,
} from '@/components/ui';
import { formatDate, formatDateTime } from '../../format';
import { AgentUpdateButton } from '../../agent-update-button';

const DAY = 86_400_000;
const ACTIONS: { action: PlatformSecurityAction; icon: LucideIcon }[] = [
  { action: 'resetPassword', icon: KeyRound },
  { action: 'disable2fa', icon: ShieldOff },
  { action: 'logout', icon: LogOut },
  { action: 'unlock', icon: Unlock },
];

export default function PlatformClubPage() {
  const { clubId } = useParams<{ clubId: string }>();
  const qc = useQueryClient();
  const toast = useToast();
  const [security, setSecurity] = useState<{
    staff: PlatformStaffView;
    action: PlatformSecurityAction;
  } | null>(null);
  const [confirmSuspend, setConfirmSuspend] = useState(false);

  const club = useQuery({
    queryKey: ['platform', 'club', clubId],
    queryFn: () => api<PlatformClubDetail>(`/platform/clubs/${clubId}/detail`),
  });
  const update = useMutation({
    mutationFn: (body: { status: ClubStatus; trialEndsAt?: string | null }) =>
      api('/platform/clubs/' + clubId, { method: 'PATCH', body }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['platform'] });
      toast(t('platform.updated'));
      setConfirmSuspend(false);
    },
    onError: (err) => toast(errorText(err), 'error'),
  });

  if (club.isPending) return <Spinner className="h-60" />;
  if (club.isError) return <ErrorBox error={club.error} onRetry={() => void club.refetch()} />;
  const c = club.data;

  const extend = () => {
    const base = Math.max(Date.now(), c.trialEndsAt ? new Date(c.trialEndsAt).getTime() : 0);
    update.mutate({ status: 'TRIAL', trialEndsAt: new Date(base + 7 * DAY).toISOString() });
  };

  return (
    <div>
      <Link
        href="/platform/clubs"
        className="text-muted-foreground hover:text-foreground mb-3 inline-flex items-center gap-1.5 text-sm font-medium"
      >
        <ArrowLeft className="h-4 w-4" />
        {t('platform.nav.clubs')}
      </Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-extrabold">{c.name}</h1>
            <Badge tone={accessTone[c.accessState]}>{t(`access.${c.accessState}`)}</Badge>
          </div>
          <p className="text-muted-foreground mt-1 text-sm">
            {c.address ?? '—'} · {t('platform.registered', { date: formatDate(c.createdAt) })}
            {c.status === 'TRIAL' &&
              c.trialEndsAt &&
              ' · ' + t('platform.trialUntil', { date: formatDate(c.trialEndsAt) })}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {c.accessState !== 'ACTIVE' && (
            <Button
              variant="success"
              disabled={update.isPending}
              onClick={() => update.mutate({ status: 'ACTIVE' })}
            >
              {t('platform.activate')}
            </Button>
          )}
          {(c.accessState === 'TRIAL' || c.accessState === 'TRIAL_EXPIRED') && (
            <Button variant="outline" disabled={update.isPending} onClick={extend}>
              {t('platform.extend', { days: 7 })}
            </Button>
          )}
          {c.status !== 'SUSPENDED' && (
            <Button variant="ghost" className="text-danger" onClick={() => setConfirmSuspend(true)}>
              {t('platform.suspend')}
            </Button>
          )}
        </div>
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={Monitor}
          tone="violet"
          label={t('platform.pcs')}
          value={`${c.pcs.online}/${c.pcs.total}`}
          hint={t('platform.club.pcsHint', { inUse: c.pcs.inUse, outdated: c.pcs.outdated })}
        />
        <StatCard
          icon={TrendingUp}
          tone="success"
          label={t('platform.revenue')}
          value={formatSum(c.stats.revenue)}
          hint={t('platform.club.sessions', { n: c.stats.sessions })}
        />
        <StatCard
          icon={Percent}
          tone="warning"
          label={t('platform.commission')}
          value={formatSum(c.settlement.commission)}
          hint={t('platform.club.rate', { pct: c.commissionBps / 100 })}
        />
        <StatCard
          icon={Activity}
          tone="sky"
          label={t('platform.activeSessions')}
          value={c.stats.activeSessions}
          hint={t('platform.club.lastSession', { at: formatDateTime(c.lastSessionAt) })}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader icon={Users} tone="primary" title={t('platform.club.staff')}>
            <p className="text-muted-foreground text-xs">{t('platform.club.staffHint')}</p>
          </CardHeader>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-muted-foreground bg-muted/40 text-left text-xs">
                <tr>
                  <th className="px-5 py-2 font-semibold">{t('platform.club.colUser')}</th>
                  <th className="px-3 py-2 font-semibold">{t('platform.club.colRole')}</th>
                  <th className="px-3 py-2 font-semibold">{t('platform.club.colSecurity')}</th>
                  <th className="px-5 py-2 text-right font-semibold">{t('platform.colActions')}</th>
                </tr>
              </thead>
              <tbody className="divide-border divide-y">
                {c.staff.map((s) => (
                  <tr key={s.userId}>
                    <td className="px-5 py-2.5">
                      <div className="font-medium">{s.firstName ?? '—'}</div>
                      <div className="text-muted-foreground text-xs">{s.login ?? '—'}</div>
                    </td>
                    <td className="px-3 py-2.5">{t(`role.${s.role}`)}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        <Badge tone={s.twoFactorEnabled ? 'green' : 'neutral'}>
                          {s.twoFactorEnabled
                            ? t('platform.club.2faOn')
                            : t('platform.club.2faOff')}
                        </Badge>
                        {s.locked && <Badge tone="red">{t('platform.club.locked')}</Badge>}
                        {s.isSuperAdmin && <Badge tone="blue">{t('nav.platform')}</Badge>}
                      </div>
                    </td>
                    <td className="px-5 py-2.5">
                      <div className="flex justify-end gap-1">
                        {!s.isSuperAdmin &&
                          ACTIONS.filter(
                            (a) =>
                              (a.action !== 'disable2fa' || s.twoFactorEnabled) &&
                              (a.action !== 'unlock' || s.locked),
                          ).map((a) => (
                            <Button
                              key={a.action}
                              size="icon"
                              variant="ghost"
                              title={t(`platform.sec.${a.action}`)}
                              aria-label={t(`platform.sec.${a.action}`)}
                              onClick={() => setSecurity({ staff: s, action: a.action })}
                            >
                              <a.icon className="h-4 w-4" />
                            </Button>
                          ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card>
          <CardHeader icon={Info} tone="neutral" title={t('platform.club.info')} />
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 px-5 pb-5 text-sm">
            <Row label={t('platform.club.phone')} value={c.contactPhone ?? '—'} />
            <Row label={t('platform.club.timezone')} value={c.timezone} />
            <Row label={t('platform.club.zones')} value={String(c.zones)} />
            <Row label={t('platform.club.customers')} value={String(c.customers)} />
            <Row label={t('platform.walletReserve')} value={formatSum(c.walletFundingBalance)} />
            <Row label={t('platform.payable')} value={formatSum(c.settlement.payable)} />
            <Row
              label={t('platform.club.require2fa')}
              value={c.require2fa ? t('common.yes') : t('common.no')}
            />
            {c.platformNote && <Row label={t('platform.note')} value={c.platformNote} />}
          </dl>
        </Card>

        <Card>
          <CardHeader
            icon={Monitor}
            tone="violet"
            title={t('platform.nav.pcs')}
            action={
              <Link
                href={'/platform/pcs?clubId=' + c.id}
                className="text-primary text-xs font-semibold hover:underline"
              >
                {t('platform.club.allPcs')}
              </Link>
            }
          />
          <div className="px-5 pb-5 text-sm">
            <div className="text-muted-foreground mb-2 text-xs">
              {t('platform.pcsPage.latest', { v: c.pcs.latestVersion ?? '—' })}
            </div>
            {c.pcs.versions.length === 0 ? (
              <p className="text-muted-foreground">{t('platform.dash.none')}</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {c.pcs.versions.map((v) => (
                  <Badge key={v.version} tone="neutral">
                    {v.version} × {v.count}
                  </Badge>
                ))}
              </div>
            )}
            <div className="mt-4">
              <AgentUpdateButton
                clubId={c.id}
                size="sm"
                outdated={c.pcs.outdated}
                latest={c.pcs.latestVersion}
              />
            </div>
            {c.pcs.withIssues > 0 && (
              <p className="text-danger mt-3 text-xs font-semibold">
                {t('platform.club.withIssues', { n: c.pcs.withIssues })}
              </p>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader icon={Building2} tone="amber" title={t('platform.club.branches')} />
          <ul className="divide-border divide-y px-5 pb-4 text-sm">
            {c.branches.length === 0 && (
              <li className="text-muted-foreground py-2">{t('platform.dash.none')}</li>
            )}
            {c.branches.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-2 py-2">
                <Link
                  href={'/platform/clubs/' + b.id}
                  className="hover:text-primary font-medium hover:underline"
                >
                  {b.name}
                </Link>
                <Badge tone={accessTone[b.accessState]}>{t(`access.${b.accessState}`)}</Badge>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardHeader
            icon={History}
            tone="sky"
            title={t('platform.club.history')}
            action={
              <Link
                href={'/platform/audit?clubId=' + c.id}
                className="text-primary text-xs font-semibold hover:underline"
              >
                {t('platform.club.fullAudit')}
              </Link>
            }
          />
          <ul className="divide-border divide-y px-5 pb-4 text-sm">
            {c.platformActions.length === 0 && (
              <li className="text-muted-foreground py-2">{t('platform.dash.none')}</li>
            )}
            {c.platformActions.map((a) => (
              <li key={a.seq} className="py-2">
                <div className="font-mono text-xs font-semibold">{a.action}</div>
                <div className="text-muted-foreground text-xs">
                  {formatDateTime(a.createdAt)} · {a.actor?.login ?? '—'}
                  {a.reason && ' · ' + a.reason}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Dialog
        open={confirmSuspend}
        onClose={() => setConfirmSuspend(false)}
        title={t('platform.suspend')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmSuspend(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={update.isPending}
              onClick={() => update.mutate({ status: 'SUSPENDED' })}
            >
              {t('platform.suspend')}
            </Button>
          </>
        }
      >
        <p className="text-sm">{t('platform.suspendConfirm', { name: c.name })}</p>
      </Dialog>

      {security && (
        <SecurityDialog
          clubId={c.id}
          staff={security.staff}
          action={security.action}
          onClose={() => setSecurity(null)}
        />
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium break-words">{value}</dd>
    </>
  );
}

function SecurityDialog({
  clubId,
  staff,
  action,
  onClose,
}: {
  clubId: string;
  staff: PlatformStaffView;
  action: PlatformSecurityAction;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const run = useMutation({
    mutationFn: () =>
      api(`/platform/clubs/${clubId}/staff/${staff.userId}/security`, {
        method: 'POST',
        body: action === 'resetPassword' ? { action, password, reason } : { action, reason },
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['platform', 'club', clubId] });
      toast(t('platform.sec.done'));
      onClose();
    },
    onError: (err) => toast(errorText(err), 'error'),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run.mutate();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t(`platform.sec.${action}`)}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form="platform-security"
            variant={action === 'unlock' ? 'default' : 'danger'}
            loading={run.isPending}
            disabled={
              reason.trim().length < 3 || (action === 'resetPassword' && password.length < 8)
            }
          >
            {t(`platform.sec.${action}`)}
          </Button>
        </>
      }
    >
      <form id="platform-security" onSubmit={submit} className="flex flex-col gap-4">
        <p className="text-sm">
          {t(`platform.sec.${action}Hint`, { name: staff.firstName ?? staff.login ?? '—' })}
        </p>
        {action === 'resetPassword' && (
          <Field label={t('platform.sec.newPassword')} hint={t('platform.sec.newPasswordHint')}>
            <Input
              type="text"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={8}
              maxLength={128}
            />
          </Field>
        )}
        <Field label={t('platform.sec.reason')}>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
        </Field>
      </form>
    </Dialog>
  );
}
