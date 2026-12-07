'use client';

import { ShieldAlert, ShieldCheck, ScrollText } from 'lucide-react';
import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { AuditEntryDto, AuditVerifyResult } from '@clubpass/shared';
import { api } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { formatDateTime, isoDay } from '@/lib/money';
import type { StaffRole } from '@/lib/types';
import { t, tMaybe, type TextKey } from '@/i18n';
import {
  Badge,
  Button,
  Card,
  Empty,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
  Switch,
} from '@/components/ui';

const PAGE = 50;

/** Amal filtri: nom prefiksi bo'yicha guruhlar */
const GROUPS = [
  'auth.',
  'staff.',
  'pcs.',
  'shifts.',
  'customers.',
  'orders.',
  'menu.',
  'clubs.',
] as const;

interface StaffMember {
  id: string;
  role: StaffRole;
  user: { id: string; login: string | null; firstName: string | null };
}

function actionLabel(action: string): string {
  const key = 'audit.action.' + action;
  const label = tMaybe(key);
  return label === key ? action : label;
}

/** `data` dan qisqa tafsilot: body maydonlari `kalit: qiymat` */
function details(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const body = (data as { body?: Record<string, unknown> }).body;
  if (!body) return '';
  return Object.entries(body)
    .filter(([, v]) => v !== '***' && v !== null && typeof v !== 'object')
    .map(([k, v]) => k + ': ' + String(v))
    .join(' · ');
}

export default function AuditPage() {
  const { club, base } = useClub();
  const [from, setFrom] = useState(isoDay(-6));
  const [to, setTo] = useState(isoDay());
  const [actorId, setActorId] = useState('');
  const [action, setAction] = useState('');
  const [suspicious, setSuspicious] = useState(false);

  const staff = useQuery({
    queryKey: clubKey(club.id, 'staff'),
    queryFn: () => api<StaffMember[]>(base + '/staff'),
  });

  const query = useInfiniteQuery({
    queryKey: clubKey(club.id, 'audit', { from, to, actorId, action, suspicious }),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api<AuditEntryDto[]>(base + '/audit', {
        query: {
          from,
          to,
          actorId,
          action,
          suspicious: suspicious ? 'true' : undefined,
          limit: PAGE,
          cursor: pageParam,
        },
      }),
    getNextPageParam: (last) => (last.length === PAGE ? last[last.length - 1]!.seq : undefined),
  });
  const rows = query.data?.pages.flat() ?? [];

  const verify = useQuery({
    queryKey: clubKey(club.id, 'audit-verify'),
    queryFn: () => api<AuditVerifyResult>(base + '/audit/verify'),
    enabled: false,
  });

  return (
    <>
      <PageHeader
        title={t('audit.title')}
        icon={ScrollText}
        actions={
          club.role === 'OWNER' && (
            <Button
              variant="outline"
              loading={verify.isFetching}
              onClick={() => void verify.refetch()}
            >
              <ShieldCheck className="h-4 w-4" />
              {t('audit.verify')}
            </Button>
          )
        }
      />
      <p className="text-muted-foreground -mt-4 mb-4 text-sm">{t('audit.subtitle')}</p>

      {verify.isError && (
        <div className="mb-4">
          <ErrorBox error={verify.error} />
        </div>
      )}
      {verify.data && (
        <Card
          className={
            'mb-4 flex items-center gap-2 p-4 text-sm font-semibold ' +
            (verify.data.ok ? 'text-emerald-600' : 'text-red-600')
          }
        >
          {verify.data.ok ? (
            <ShieldCheck className="h-5 w-5" />
          ) : (
            <ShieldAlert className="h-5 w-5" />
          )}
          {verify.data.ok
            ? t('audit.verifyOk', { n: verify.data.checked })
            : t('audit.verifyBroken', { seq: verify.data.brokenAt ?? '?' })}
        </Card>
      )}

      <Card className="mb-4 grid grid-cols-2 items-end gap-3 p-4 md:grid-cols-5">
        <Field label={t('common.from')}>
          <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label={t('common.to')}>
          <Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label={t('audit.col.actor')}>
          <Select value={actorId} onChange={(e) => setActorId(e.target.value)}>
            <option value="">{t('audit.allActors')}</option>
            {staff.data?.map((s) => (
              <option key={s.id} value={s.user.id}>
                {s.user.firstName ?? s.user.login ?? '—'}
                {s.user.login ? ' (' + s.user.login + ')' : ''}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('audit.actionFilter')}>
          <Select value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="">{t('common.all')}</option>
            {GROUPS.map((g) => (
              <option key={g} value={g}>
                {t(('audit.group.' + g) as TextKey)}
              </option>
            ))}
          </Select>
        </Field>
        <label className="flex h-10 items-center gap-2 text-sm">
          <Switch checked={suspicious} onChange={setSuspicious} />
          {t('audit.onlySuspicious')}
        </label>
      </Card>

      <Card className="overflow-x-auto">
        {query.isPending && <Spinner />}
        {query.isError && (
          <div className="p-4">
            <ErrorBox error={query.error} onRetry={() => void query.refetch()} />
          </div>
        )}
        {query.isSuccess && rows.length === 0 && <Empty>{t('common.empty')}</Empty>}
        {rows.length > 0 && (
          <table className="w-full min-w-[820px] text-sm">
            <thead className="text-muted-foreground border-border border-b text-left text-xs">
              <tr>
                <th className="px-4 py-2 font-medium">{t('audit.col.time')}</th>
                <th className="px-4 py-2 font-medium">{t('audit.col.actor')}</th>
                <th className="px-4 py-2 font-medium">{t('audit.col.action')}</th>
                <th className="px-4 py-2 font-medium">{t('audit.col.details')}</th>
                <th className="px-4 py-2 font-medium">{t('audit.col.ip')}</th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {rows.map((e) => (
                <tr key={e.seq} className={e.suspicious ? 'bg-amber-500/5' : undefined}>
                  <td className="tabular px-4 py-2 whitespace-nowrap">
                    {formatDateTime(e.createdAt)}
                  </td>
                  <td className="px-4 py-2">
                    {e.actor ? (e.actor.firstName ?? e.actor.login ?? '—') : '—'}
                    {e.actor?.login && (
                      <div className="text-muted-foreground text-xs">{e.actor.login}</div>
                    )}
                  </td>
                  <td className="px-4 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{actionLabel(e.action)}</span>
                      {e.suspicious && <Badge tone="amber">{t('audit.suspicious')}</Badge>}
                    </div>
                    {e.reason && (
                      <div className="text-muted-foreground text-xs">
                        {t('audit.reason', { text: e.reason })}
                      </div>
                    )}
                  </td>
                  <td
                    className="text-muted-foreground max-w-[360px] truncate px-4 py-2 text-xs"
                    title={JSON.stringify(e.data)}
                  >
                    {details(e.data) || '—'}
                  </td>
                  <td className="tabular text-muted-foreground px-4 py-2 text-xs">{e.ip ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {query.hasNextPage && (
          <div className="flex justify-center p-3">
            <Button
              variant="outline"
              loading={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              {t('common.more')}
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}
