'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Building2,
  Clock,
  Monitor,
  Percent,
  Trophy,
  TrendingUp,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { formatSum } from '@/lib/money';
import { cn } from '@/lib/cn';
import type { PlatformAttention, PlatformDashboard, PlatformStats } from '@/lib/types';
import { t } from '@/i18n';
import { Badge, Card, CardHeader, Empty, ErrorBox, Spinner, StatCard } from '@/components/ui';
import { formatDate } from './format';

const RANGES = [7, 30, 90] as const;
const attentionTone: Record<PlatformAttention, 'red' | 'amber' | 'neutral'> = {
  TRIAL_EXPIRED: 'red',
  ALL_OFFLINE: 'amber',
  NO_PCS: 'neutral',
  NO_SESSIONS: 'amber',
};

export default function PlatformDashboardPage() {
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const stats = useQuery({
    queryKey: ['platform', 'stats'],
    queryFn: () => api<PlatformStats>('/platform/stats'),
    refetchInterval: 60_000,
  });
  const dash = useQuery({
    queryKey: ['platform', 'dashboard', days],
    queryFn: () => api<PlatformDashboard>('/platform/dashboard', { query: { days } }),
    placeholderData: (prev) => prev,
    refetchInterval: 120_000,
  });
  const s = stats.data;
  const d = dash.data;

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">{t('platform.nav.dashboard')}</h1>
          <p className="text-muted-foreground mt-1 text-sm">{t('platform.dash.subtitle')}</p>
        </div>
        <div className="bg-muted flex rounded-lg p-1">
          {RANGES.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setDays(r)}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-semibold transition-colors',
                days === r ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground',
              )}
            >
              {t('platform.dash.days', { days: r })}
            </button>
          ))}
        </div>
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
            hint={t('platform.dash.last30')}
          />
          <StatCard
            icon={Percent}
            tone="warning"
            label={t('platform.commission')}
            value={s ? formatSum(s.commission) : '—'}
            hint={t('platform.dash.last30')}
          />
        </div>
      )}

      {dash.isPending ? (
        <Spinner className="h-60" />
      ) : dash.isError ? (
        <ErrorBox error={dash.error} onRetry={() => void dash.refetch()} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-3">
          <Card className="xl:col-span-3">
            <CardHeader icon={BarChart3} tone="primary" title={t('platform.dash.chart')}>
              <p className="text-muted-foreground text-xs">{t('platform.dash.chartHint')}</p>
            </CardHeader>
            <RevenueChart daily={d!.daily} />
          </Card>

          <Card>
            <CardHeader icon={Clock} tone="amber" title={t('platform.dash.trialsEnding')} />
            {d!.trialsEnding.length === 0 ? (
              <Empty>{t('platform.dash.none')}</Empty>
            ) : (
              <ul className="divide-border divide-y px-5 pb-3">
                {d!.trialsEnding.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <ClubLink id={c.id} name={c.name} />
                      <div className="text-muted-foreground truncate text-xs">
                        {c.owner.firstName ?? c.owner.login}{' '}
                        {c.contactPhone && '· ' + c.contactPhone}
                      </div>
                    </div>
                    <Badge tone="amber">{formatDate(c.trialEndsAt)}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader icon={AlertTriangle} tone="danger" title={t('platform.dash.attention')} />
            {d!.attention.length === 0 ? (
              <Empty>{t('platform.dash.allGood')}</Empty>
            ) : (
              <ul className="divide-border max-h-80 divide-y overflow-y-auto px-5 pb-3">
                {d!.attention.map((c) => (
                  <li key={c.id} className="py-2.5">
                    <ClubLink id={c.id} name={c.name} />
                    <div className="mt-1 flex flex-wrap gap-1">
                      {c.reasons.map((r) => (
                        <Badge key={r} tone={attentionTone[r]}>
                          {t(`platform.attention.${r}`)}
                        </Badge>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader icon={Trophy} tone="success" title={t('platform.dash.top')}>
              <p className="text-muted-foreground text-xs">{t('platform.dash.last30')}</p>
            </CardHeader>
            {d!.topClubs.length === 0 ? (
              <Empty>{t('platform.dash.none')}</Empty>
            ) : (
              <ol className="px-5 pb-4">
                {d!.topClubs.map((c, i) => {
                  const max = BigInt(d!.topClubs[0]!.revenue) || 1n;
                  const pct = Number((BigInt(c.revenue) * 100n) / max);
                  return (
                    <li key={c.id} className="py-2">
                      <div className="flex items-center justify-between gap-3 text-sm">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="text-muted-foreground tabular w-4 text-xs">{i + 1}</span>
                          <ClubLink id={c.id} name={c.name} />
                        </span>
                        <span className="tabular font-semibold">{formatSum(c.revenue)}</span>
                      </div>
                      <div className="bg-muted mt-1.5 h-1.5 overflow-hidden rounded-full">
                        <div
                          className="bg-success h-full rounded-full"
                          style={{ width: pct + '%' }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

function ClubLink({ id, name }: { id: string; name: string }) {
  return (
    <Link
      href={'/platform/clubs/' + id}
      className="hover:text-primary truncate font-semibold hover:underline"
    >
      {name}
    </Link>
  );
}

/** Kunlik tushum ustunlari, ichida komissiya ulushi; pastda yangi klublar soni */
function RevenueChart({ daily }: { daily: PlatformDashboard['daily'] }) {
  const max = daily.reduce((m, x) => (BigInt(x.revenue) > m ? BigInt(x.revenue) : m), 0n) || 1n;
  const total = daily.reduce((sum, x) => sum + BigInt(x.revenue), 0n);
  const commission = daily.reduce((sum, x) => sum + BigInt(x.commission), 0n);
  const newClubs = daily.reduce((sum, x) => sum + x.newClubs, 0);
  const step = Math.ceil(daily.length / 10);
  return (
    <div className="px-5 pb-5">
      <div className="mb-4 flex flex-wrap gap-6 text-sm">
        <Legend color="bg-primary" label={t('platform.revenue')} value={formatSum(total)} />
        <Legend color="bg-warning" label={t('platform.commission')} value={formatSum(commission)} />
        <Legend color="bg-success" label={t('platform.dash.newClubs')} value={String(newClubs)} />
      </div>
      <div className="flex h-48 items-end gap-[3px]">
        {daily.map((x) => {
          const rev = BigInt(x.revenue);
          const h = Number((rev * 1000n) / max) / 10;
          const ch = rev > 0n ? Number((BigInt(x.commission) * 1000n) / rev) / 10 : 0;
          return (
            <div
              key={x.date}
              className="group relative flex h-full flex-1 flex-col justify-end"
              title={`${x.date.split('-').reverse().join('.')}\n${t('platform.revenue')}: ${formatSum(x.revenue)}\n${t('platform.commission')}: ${formatSum(x.commission)}\n${t('platform.dash.newClubs')}: ${x.newClubs}`}
            >
              <div
                className="bg-primary/70 group-hover:bg-primary flex min-h-[2px] flex-col justify-end overflow-hidden rounded-t transition-colors"
                style={{ height: Math.max(h, rev > 0n ? 2 : 0.8) + '%' }}
              >
                <div className="bg-warning w-full" style={{ height: ch + '%' }} />
              </div>
              {x.newClubs > 0 && (
                <span className="bg-success absolute -bottom-2.5 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full" />
              )}
            </div>
          );
        })}
      </div>
      <div className="text-muted-foreground mt-4 flex gap-[3px] text-[10px]">
        {daily.map((x, i) => (
          <span key={x.date} className="flex-1 text-center whitespace-nowrap">
            {i % step === 0 ? x.date.slice(8, 10) + '.' + x.date.slice(5, 7) : ''}
          </span>
        ))}
      </div>
    </div>
  );
}

function Legend({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className={cn('h-2.5 w-2.5 rounded-sm', color)} />
      <span className="text-muted-foreground">{label}:</span>
      <span className="tabular font-bold">{value}</span>
    </div>
  );
}
