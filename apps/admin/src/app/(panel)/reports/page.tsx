'use client';

import {
  Activity,
  BarChart3,
  CalendarDays,
  Coffee,
  Monitor,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { formatMinutes, formatSum, isoDay } from '@/lib/money';
import type { Report } from '@/lib/types';
import { cn } from '@/lib/cn';
import { BlockGrid } from '@/components/block-grid';
import { TopAppsCard } from '@/components/programs';
import { t } from '@/i18n';
import {
  Button,
  Card,
  CardHeader,
  Empty,
  ErrorBox,
  Input,
  PageHeader,
  StatCard,
  Spinner,
} from '@/components/ui';

export default function ReportsPage() {
  const { club, base, isManager } = useClub();
  const [from, setFrom] = useState(isoDay(-6));
  const [to, setTo] = useState(isoDay());
  const report = useQuery({
    queryKey: clubKey(club.id, 'report', from, to),
    queryFn: () => api<Report>(base + '/reports/summary', { query: { from, to } }),
    enabled: isManager && from <= to,
  });

  const preset = (days: number) => {
    setFrom(isoDay(-(days - 1)));
    setTo(isoDay());
  };

  return (
    <>
      <PageHeader
        title={t('reports.title')}
        icon={BarChart3}
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => preset(1)}>
              {t('reports.range.today')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => preset(7)}>
              {t('reports.range.7')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => preset(30)}>
              {t('reports.range.30')}
            </Button>
            <Input
              type="date"
              className="w-auto"
              value={from}
              max={to}
              onChange={(e) => setFrom(e.target.value)}
              aria-label={t('common.from')}
            />
            <Input
              type="date"
              className="w-auto"
              value={to}
              min={from}
              onChange={(e) => setTo(e.target.value)}
              aria-label={t('common.to')}
            />
          </>
        }
      />
      {report.isPending && <Spinner />}
      {report.isError && <ErrorBox error={report.error} onRetry={() => void report.refetch()} />}
      {report.data && <ReportView r={report.data} from={from} to={to} />}
    </>
  );
}

function ReportView({ r, from, to }: { r: Report; from: string; to: string }) {
  const sessions = BigInt(r.totals.walletSessions) + BigInt(r.totals.cashSessions);
  const bar = BigInt(r.totals.walletOrders) + BigInt(r.totals.cashOrders);
  const maxDay = r.days.reduce((m, d) => (BigInt(d.revenue) > m ? BigInt(d.revenue) : m), 0n);
  const busyPcs = r.occupancy.pcs.filter((p) => p.busyMinutes > 0).length;

  return (
    <BlockGrid
      page="reports"
      blocks={[
        {
          id: 'stats',
          title: t('reports.title'),
          span: 12,
          node: (
            <div className="@container">
              <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @4xl:grid-cols-4">
                <StatCard
                  icon={TrendingUp}
                  tone="success"
                  label={t('reports.revenue')}
                  value={formatSum(r.totals.revenue)}
                  hint={t('reports.revenueHint')}
                />
                <StatCard
                  icon={Monitor}
                  tone="violet"
                  label={t('reports.sessions')}
                  value={formatSum(sessions)}
                  hint={`${r.totals.sessionCount} · ${t('hall.wallet')} ${formatSum(r.totals.walletSessions)} · ${t('hall.cash')} ${formatSum(r.totals.cashSessions)}`}
                />
                <StatCard
                  icon={Coffee}
                  tone="warning"
                  label={t('reports.bar')}
                  value={formatSum(bar)}
                  hint={`${t('hall.wallet')} ${formatSum(r.totals.walletOrders)} · ${t('hall.cash')} ${formatSum(r.totals.cashOrders)}`}
                />
                <StatCard
                  icon={Activity}
                  tone="violet"
                  label={t('reports.occupancy')}
                  value={r.occupancy.percent + '%'}
                  hint={t('reports.occupancyHint', { busy: busyPcs, pcs: r.occupancy.pcCount })}
                />
              </div>
            </div>
          ),
        },
        {
          id: 'apps',
          title: t('programs.topTitle'),
          span: 6,
          node: <TopAppsCard from={from} to={to} />,
        },
        {
          id: 'daily',
          title: t('reports.daily'),
          span: 12,
          node: (
            <Card className="h-full overflow-x-auto">
              <CardHeader title={t('reports.daily')} icon={CalendarDays} tone="sky">
                <p className="text-muted-foreground text-xs">
                  {t('reports.topups')}: {formatSum(r.totals.cashTopups)} —{' '}
                  {t('reports.topupsHint')}
                </p>
              </CardHeader>
              <table className="w-full min-w-[720px] text-sm">
                <thead className="text-muted-foreground border-border border-y text-left text-xs">
                  <tr>
                    <th className="px-4 py-2 font-medium">{t('reports.col.date')}</th>
                    <th className="w-1/4 px-4 py-2" />
                    <th className="px-4 py-2 text-right font-medium">
                      {t('reports.col.walletSessions')}
                    </th>
                    <th className="px-4 py-2 text-right font-medium">
                      {t('reports.col.cashSessions')}
                    </th>
                    <th className="px-4 py-2 text-right font-medium">
                      {t('reports.col.walletOrders')}
                    </th>
                    <th className="px-4 py-2 text-right font-medium">
                      {t('reports.col.cashOrders')}
                    </th>
                    <th className="px-4 py-2 text-right font-medium">{t('reports.col.revenue')}</th>
                  </tr>
                </thead>
                <tbody className="divide-border divide-y">
                  {r.days.map((d) => {
                    const pct = maxDay > 0n ? Number((BigInt(d.revenue) * 100n) / maxDay) : 0;
                    return (
                      <tr key={d.date}>
                        <td className="px-4 py-2 whitespace-nowrap">{d.date}</td>
                        <td className="px-4 py-2">
                          <div className="bg-muted h-2 rounded">
                            <div className="bg-primary h-2 rounded" style={{ width: pct + '%' }} />
                          </div>
                        </td>
                        <td className="tabular px-4 py-2 text-right">
                          {formatSum(d.walletSessions)}
                        </td>
                        <td className="tabular px-4 py-2 text-right">
                          {formatSum(d.cashSessions)}
                        </td>
                        <td className="tabular px-4 py-2 text-right">
                          {formatSum(d.walletOrders)}
                        </td>
                        <td className="tabular px-4 py-2 text-right">{formatSum(d.cashOrders)}</td>
                        <td className="tabular px-4 py-2 text-right font-semibold">
                          {formatSum(d.revenue)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          ),
        },
        {
          id: 'byPc',
          title: t('reports.byPc'),
          span: 6,
          node: (
            <Card className="h-full">
              <CardHeader title={t('reports.byPc')} icon={Monitor} tone="violet" />
              <div className="flex flex-col gap-2 px-5 pb-5">
                {r.occupancy.pcs.length === 0 && <Empty>{t('common.empty')}</Empty>}
                {r.occupancy.pcs.map((p) => (
                  <div key={p.pcId} className="flex items-center gap-3 text-sm">
                    <span className="w-12 font-medium">#{p.number}</span>
                    <div className="bg-muted h-2 flex-1 rounded">
                      <div
                        className={cn('h-2 rounded', p.percent > 0 ? 'bg-success' : '')}
                        style={{ width: Math.min(100, p.percent) + '%' }}
                      />
                    </div>
                    <span className="tabular text-muted-foreground w-28 text-right">
                      {p.percent}% · {formatMinutes(p.busyMinutes)}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          ),
        },
        {
          id: 'top',
          title: t('reports.top'),
          span: 6,
          node: (
            <Card className="h-full overflow-x-auto">
              <CardHeader title={t('reports.top')} icon={Trophy} tone="warning" />
              {r.topCustomers.length === 0 ? (
                <Empty>{t('common.empty')}</Empty>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-muted-foreground border-border border-y text-left text-xs">
                    <tr>
                      <th className="px-4 py-2 font-medium">{t('reports.col.customer')}</th>
                      <th className="px-4 py-2 text-right font-medium">
                        {t('reports.col.visits')}
                      </th>
                      <th className="px-4 py-2 text-right font-medium">{t('reports.col.time')}</th>
                      <th className="px-4 py-2 text-right font-medium">{t('reports.col.spent')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-border divide-y">
                    {r.topCustomers.map((c) => (
                      <tr key={c.userId}>
                        <td className="px-4 py-2">
                          {c.firstName ?? t('topup.noName')}
                          {c.phone && <span className="text-muted-foreground ml-2">{c.phone}</span>}
                        </td>
                        <td className="tabular px-4 py-2 text-right">{c.sessions}</td>
                        <td className="tabular px-4 py-2 text-right">{formatMinutes(c.minutes)}</td>
                        <td className="tabular px-4 py-2 text-right font-semibold">
                          {formatSum(c.total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          ),
        },
      ]}
    />
  );
}
