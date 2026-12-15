'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowUpCircle, Monitor, Search, Wifi } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import type { PlatformClub, PlatformPcs } from '@/lib/types';
import { t } from '@/i18n';
import { Badge, Card, Empty, ErrorBox, Input, Select, Spinner, StatCard } from '@/components/ui';
import { formatDateTime } from '../format';
import { AgentUpdateButton } from '../agent-update-button';

const FILTERS = ['', 'offline', 'outdated', 'issues'] as const;

export default function PlatformPcsPage() {
  return (
    <Suspense fallback={<Spinner className="h-60" />}>
      <PcsView />
    </Suspense>
  );
}

function PcsView() {
  const params = useSearchParams();
  const [clubId, setClubId] = useState(params.get('clubId') ?? '');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('');
  const [q, setQ] = useState('');

  const clubs = useQuery({
    queryKey: ['platform', 'clubs', '', ''],
    queryFn: () => api<PlatformClub[]>('/platform/clubs'),
  });
  const pcs = useQuery({
    queryKey: ['platform', 'pcs', clubId, filter, q.trim()],
    queryFn: () => api<PlatformPcs>('/platform/pcs', { query: { clubId, filter, q: q.trim() } }),
    placeholderData: (prev) => prev,
    refetchInterval: 30_000,
  });
  const d = pcs.data;

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">{t('platform.nav.pcs')}</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {t('platform.pcsPage.subtitle')} ·{' '}
            {t('platform.pcsPage.latest', { v: d?.latestVersion ?? '—' })}
          </p>
        </div>
        {d && !clubId && (
          <AgentUpdateButton outdated={d.summary.outdated} latest={d.latestVersion} />
        )}
        {d && clubId && (
          <AgentUpdateButton
            clubId={clubId}
            outdated={d.summary.outdated}
            latest={d.latestVersion}
          />
        )}
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={Monitor}
          tone="violet"
          label={t('platform.pcs')}
          value={d?.summary.total ?? '—'}
        />
        <StatCard
          icon={Wifi}
          tone="success"
          label={t('platform.pcsPage.online')}
          value={d?.summary.online ?? '—'}
        />
        <StatCard
          icon={ArrowUpCircle}
          tone="amber"
          label={t('platform.pcsPage.outdated')}
          value={d?.summary.outdated ?? '—'}
        />
        <StatCard
          icon={AlertTriangle}
          tone="danger"
          label={t('platform.pcsPage.issues')}
          value={d?.summary.withIssues ?? '—'}
        />
      </div>

      {d && d.versions.length > 0 && (
        <Card className="mb-6 p-4">
          <div className="text-muted-foreground mb-2 text-xs font-semibold uppercase">
            {t('platform.pcsPage.versions')}
          </div>
          <div className="bg-muted flex h-3 overflow-hidden rounded-full">
            {d.versions.map((v, i) => (
              <div
                key={v.version}
                title={`${v.version}: ${v.count}`}
                className={cn(
                  'h-full',
                  v.version === d.latestVersion
                    ? 'bg-success'
                    : ['bg-primary', 'bg-violet-500', 'bg-amber-500', 'bg-sky-500', 'bg-pink-500'][
                        i % 5
                      ],
                )}
                style={{ width: (v.count * 100) / d.summary.total + '%' }}
              />
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-3 text-xs">
            {d.versions.map((v) => (
              <span key={v.version} className="tabular">
                <b>{v.version}</b> — {v.count}
              </span>
            ))}
          </div>
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="border-border flex flex-wrap items-center gap-3 border-b p-4">
          <div className="relative w-full max-w-xs">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <Input
              className="pl-9"
              placeholder={t('platform.pcsPage.search')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <Select className="w-56" value={clubId} onChange={(e) => setClubId(e.target.value)}>
            <option value="">{t('platform.allClubs')}</option>
            {clubs.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f || 'all'}
                type="button"
                onClick={() => setFilter(f)}
                className={cn(
                  'rounded-full px-3 py-1 text-xs font-semibold transition-colors',
                  filter === f
                    ? 'bg-primary text-white'
                    : 'bg-muted text-muted-foreground hover:text-foreground',
                )}
              >
                {f ? t(`platform.pcsPage.f.${f}`) : t('common.all')}
              </button>
            ))}
          </div>
        </div>
        {pcs.isPending ? (
          <Spinner className="h-40" />
        ) : pcs.isError ? (
          <div className="p-4">
            <ErrorBox error={pcs.error} onRetry={() => void pcs.refetch()} />
          </div>
        ) : d!.pcs.length === 0 ? (
          <Empty>{t('common.empty')}</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead className="text-muted-foreground bg-muted/40 text-left text-xs">
                <tr>
                  <th className="px-5 py-2 font-semibold">{t('platform.colClub')}</th>
                  <th className="px-3 py-2 font-semibold">PC</th>
                  <th className="px-3 py-2 font-semibold">{t('platform.colState')}</th>
                  <th className="px-3 py-2 font-semibold">{t('platform.pcsPage.colAgent')}</th>
                  <th className="px-3 py-2 font-semibold">{t('platform.pcsPage.colNet')}</th>
                  <th className="px-3 py-2 font-semibold">{t('platform.pcsPage.colHardware')}</th>
                  <th className="px-5 py-2 font-semibold">{t('platform.pcsPage.colSeen')}</th>
                </tr>
              </thead>
              <tbody className="divide-border divide-y">
                {d!.pcs.map((pc) => (
                  <tr key={pc.id} className="hover:bg-muted/30">
                    <td className="px-5 py-2.5">
                      <Link
                        href={'/platform/clubs/' + pc.club.id}
                        className="hover:text-primary font-medium hover:underline"
                      >
                        {pc.club.name}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold">#{pc.number}</div>
                      <div className="text-muted-foreground text-xs">{pc.hostname ?? '—'}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        <Badge tone={pc.online ? 'green' : 'neutral'}>
                          {pc.online ? t('platform.pcsPage.online') : t('platform.pcsPage.offline')}
                        </Badge>
                        {pc.issues.map((i) => (
                          <Badge key={i} tone="red">
                            {t(`issue.${i}`)}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={cn(
                          'tabular font-mono text-xs',
                          pc.outdated && 'text-warning-foreground font-bold',
                        )}
                      >
                        {pc.agentVersion ?? '—'}
                      </span>
                      {pc.update && pc.update.version !== pc.agentVersion && (
                        <div className="mt-1">
                          <Badge
                            tone={pc.update.state === 'FAILED' ? 'red' : 'blue'}
                            title={pc.update.error ?? undefined}
                          >
                            {pc.update.version}: {t(`agentUpd.state.${pc.update.state}`)}
                          </Badge>
                        </div>
                      )}
                    </td>
                    <td className="text-muted-foreground px-3 py-2.5 text-xs">
                      {pc.localIp ?? '—'}
                      {pc.publicIp && <div>{pc.publicIp}</div>}
                    </td>
                    <td className="text-muted-foreground max-w-56 px-3 py-2.5 text-xs">
                      {pc.hardware ? (
                        <>
                          <div className="truncate">{pc.hardware.cpu ?? '—'}</div>
                          <div className="truncate">
                            {pc.hardware.gpu ?? '—'}
                            {pc.hardware.ramGb ? ` · ${pc.hardware.ramGb} GB` : ''}
                          </div>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="tabular text-muted-foreground px-5 py-2.5 text-xs">
                      {formatDateTime(pc.lastSeenAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d!.pcs.length >= d!.limit && (
              <p className="text-muted-foreground border-border border-t p-3 text-center text-xs">
                {t('platform.pcsPage.limited', { n: d!.limit })}
              </p>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
