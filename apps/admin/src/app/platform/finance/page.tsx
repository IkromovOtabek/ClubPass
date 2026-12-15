'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { CreditCard, Download, HandCoins, Percent, Receipt, TrendingUp } from 'lucide-react';
import { api } from '@/lib/api';
import { accessTone } from '@/lib/access';
import { formatSum } from '@/lib/money';
import { cn } from '@/lib/cn';
import type { PlatformFinance, PlatformPaymentStatus, PlatformPaymentsPage } from '@/lib/types';
import { t } from '@/i18n';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Empty,
  ErrorBox,
  Field,
  Input,
  Select,
  Spinner,
  StatCard,
} from '@/components/ui';
import { dayStart, downloadCsv, formatDateTime, toDateInput } from '../format';

type Preset = 'month' | 'prevMonth' | 'days30';
const PROVIDERS = ['', 'CLICK', 'PAYME', 'CASH'] as const;
const STATUSES: ('' | PlatformPaymentStatus)[] = [
  '',
  'COMPLETED',
  'PENDING',
  'CANCELLED',
  'FAILED',
];
const statusTone: Record<PlatformPaymentStatus, 'green' | 'amber' | 'red' | 'neutral'> = {
  COMPLETED: 'green',
  PENDING: 'amber',
  CANCELLED: 'neutral',
  FAILED: 'red',
};

function presetRange(p: Preset): { from: string; to: string } {
  const now = new Date();
  if (p === 'days30') return { from: toDateInput(dayStart(29)), to: toDateInput(now) };
  const first = new Date(now.getFullYear(), now.getMonth() - (p === 'prevMonth' ? 1 : 0), 1);
  const last = p === 'prevMonth' ? new Date(now.getFullYear(), now.getMonth(), 0) : now;
  return { from: toDateInput(first), to: toDateInput(last) };
}

export default function PlatformFinancePage() {
  const [range, setRange] = useState(() => presetRange('month'));
  const [preset, setPreset] = useState<Preset | null>('month');
  const [provider, setProvider] = useState<(typeof PROVIDERS)[number]>('');
  const [status, setStatus] = useState<'' | PlatformPaymentStatus>('');

  const period = useMemo(() => {
    const from = new Date(range.from + 'T00:00:00');
    const to = new Date(range.to + 'T00:00:00');
    to.setDate(to.getDate() + 1);
    return { from: from.toISOString(), to: to.toISOString(), valid: to > from };
  }, [range]);

  const finance = useQuery({
    queryKey: ['platform', 'finance', period.from, period.to],
    queryFn: () =>
      api<PlatformFinance>('/platform/finance', { query: { from: period.from, to: period.to } }),
    enabled: period.valid,
    placeholderData: (prev) => prev,
  });
  const payments = useInfiniteQuery({
    queryKey: ['platform', 'payments', provider, status],
    queryFn: ({ pageParam }) =>
      api<PlatformPaymentsPage>('/platform/payments', {
        query: { provider, status, cursor: pageParam ?? '' },
      }),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextCursor,
  });

  const choose = (p: Preset) => {
    setPreset(p);
    setRange(presetRange(p));
  };
  const f = finance.data;
  const online = f?.payments.filter((p) => p.provider !== 'CASH') ?? [];
  const onlineSum = online.reduce((s, p) => s + BigInt(p.amount), 0n);
  const onlineCount = online.reduce((s, p) => s + p.count, 0);

  const exportCsv = () => {
    if (!f) return;
    downloadCsv(`clubpass-hisob-${range.from}_${range.to}.csv`, [
      [
        t('platform.colClub'),
        t('platform.colState'),
        t('platform.commissionPct'),
        t('platform.settlementGross'),
        t('platform.commission'),
        t('platform.payable'),
        t('platform.historicalGross'),
        t('platform.walletReserve'),
      ],
      ...f.clubs.map((c) => [
        c.name,
        t(`access.${c.accessState}`),
        c.commissionBps / 100,
        formatSum(c.gross, ''),
        formatSum(c.commission, ''),
        formatSum(c.payable, ''),
        formatSum(c.historicalGross, ''),
        formatSum(c.walletFundingBalance, ''),
      ]),
    ]);
  };

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">{t('platform.nav.finance')}</h1>
          <p className="text-muted-foreground mt-1 text-sm">{t('platform.fin.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="bg-muted flex rounded-lg p-1">
            {(['month', 'prevMonth', 'days30'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => choose(p)}
                className={cn(
                  'rounded-md px-3 py-1 text-xs font-semibold',
                  preset === p ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground',
                )}
              >
                {t(`platform.fin.${p}`)}
              </button>
            ))}
          </div>
          <Field label={t('platform.periodFrom')}>
            <Input
              type="date"
              value={range.from}
              onChange={(e) => {
                setPreset(null);
                setRange((r) => ({ ...r, from: e.target.value }));
              }}
            />
          </Field>
          <Field label={t('platform.periodTo')}>
            <Input
              type="date"
              value={range.to}
              onChange={(e) => {
                setPreset(null);
                setRange((r) => ({ ...r, to: e.target.value }));
              }}
            />
          </Field>
          <Button variant="outline" onClick={exportCsv} disabled={!f}>
            <Download className="h-4 w-4" />
            CSV
          </Button>
        </div>
      </div>

      {finance.isError ? (
        <ErrorBox error={finance.error} onRetry={() => void finance.refetch()} />
      ) : (
        <>
          <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              icon={TrendingUp}
              tone="success"
              label={t('platform.settlementGross')}
              value={f ? formatSum(f.totals.gross) : '—'}
              hint={
                f && BigInt(f.totals.historicalGross) > 0n
                  ? t('platform.fin.historical', { sum: formatSum(f.totals.historicalGross) })
                  : undefined
              }
            />
            <StatCard
              icon={Percent}
              tone="warning"
              label={t('platform.commission')}
              value={f ? formatSum(f.totals.commission) : '—'}
            />
            <StatCard
              icon={HandCoins}
              tone="primary"
              label={t('platform.payable')}
              value={f ? formatSum(f.totals.payable) : '—'}
            />
            <StatCard
              icon={CreditCard}
              tone="sky"
              label={t('platform.fin.online')}
              value={f ? formatSum(onlineSum.toString()) : '—'}
              hint={f && t('platform.fin.onlineHint', { n: onlineCount })}
            />
          </div>

          <Card className="mb-6 overflow-hidden">
            <CardHeader icon={Receipt} tone="success" title={t('platform.fin.byClub')} />
            {!f ? (
              <Spinner className="h-40" />
            ) : f.clubs.length === 0 ? (
              <Empty>{t('common.empty')}</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <thead className="text-muted-foreground bg-muted/40 text-left text-xs">
                    <tr>
                      <th className="px-5 py-2 font-semibold">{t('platform.colClub')}</th>
                      <th className="px-3 py-2 text-right font-semibold">%</th>
                      <th className="px-3 py-2 text-right font-semibold">
                        {t('platform.settlementGross')}
                      </th>
                      <th className="px-3 py-2 text-right font-semibold">
                        {t('platform.commission')}
                      </th>
                      <th className="px-3 py-2 text-right font-semibold">
                        {t('platform.payable')}
                      </th>
                      <th className="px-5 py-2 text-right font-semibold">
                        {t('platform.walletReserve')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-border divide-y">
                    {f.clubs.map((c) => (
                      <tr key={c.id} className="hover:bg-muted/30">
                        <td className="px-5 py-2.5">
                          <Link
                            href={'/platform/clubs/' + c.id}
                            className="hover:text-primary font-semibold hover:underline"
                          >
                            {c.name}
                          </Link>
                          <Badge tone={accessTone[c.accessState]} className="ml-2">
                            {t(`access.${c.accessState}`)}
                          </Badge>
                        </td>
                        <td className="tabular px-3 py-2.5 text-right">{c.commissionBps / 100}</td>
                        <td className="tabular px-3 py-2.5 text-right font-medium">
                          {formatSum(c.gross)}
                        </td>
                        <td className="tabular px-3 py-2.5 text-right">
                          {formatSum(c.commission)}
                        </td>
                        <td className="tabular px-3 py-2.5 text-right">{formatSum(c.payable)}</td>
                        <td className="tabular px-5 py-2.5 text-right">
                          {formatSum(c.walletFundingBalance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      <Card className="overflow-hidden">
        <CardHeader
          icon={CreditCard}
          tone="sky"
          title={t('platform.fin.payments')}
          action={
            <div className="flex gap-2">
              <Select
                value={provider}
                onChange={(e) => setProvider(e.target.value as typeof provider)}
              >
                {PROVIDERS.map((p) => (
                  <option key={p || 'all'} value={p}>
                    {p ? t(`platform.provider.${p}`) : t('platform.fin.allProviders')}
                  </option>
                ))}
              </Select>
              <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                {STATUSES.map((s) => (
                  <option key={s || 'all'} value={s}>
                    {s ? t(`platform.payStatus.${s}`) : t('platform.fin.allStatuses')}
                  </option>
                ))}
              </Select>
            </div>
          }
        />
        {payments.isPending ? (
          <Spinner className="h-40" />
        ) : payments.isError ? (
          <div className="p-4">
            <ErrorBox error={payments.error} onRetry={() => void payments.refetch()} />
          </div>
        ) : payments.data.pages[0]!.items.length === 0 ? (
          <Empty>{t('common.empty')}</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="text-muted-foreground bg-muted/40 text-left text-xs">
                <tr>
                  <th className="px-5 py-2 font-semibold">{t('platform.fin.colTime')}</th>
                  <th className="px-3 py-2 font-semibold">{t('platform.fin.colCustomer')}</th>
                  <th className="px-3 py-2 font-semibold">{t('platform.fin.colProvider')}</th>
                  <th className="px-3 py-2 font-semibold">{t('platform.colClub')}</th>
                  <th className="px-3 py-2 font-semibold">{t('platform.colState')}</th>
                  <th className="px-5 py-2 text-right font-semibold">
                    {t('platform.fin.colAmount')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-border divide-y">
                {payments.data.pages.flatMap((pg) =>
                  pg.items.map((p) => (
                    <tr key={p.id}>
                      <td className="tabular px-5 py-2.5 text-xs">
                        {formatDateTime(p.createdAt)}
                        <div className="text-muted-foreground">#{p.seq}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium">{p.user.firstName ?? '—'}</div>
                        <div className="text-muted-foreground text-xs">
                          {p.user.phone ?? (p.user.telegramId ? 'tg ' + p.user.telegramId : '—')}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">{t(`platform.provider.${p.provider}`)}</td>
                      <td className="px-3 py-2.5">{p.club?.name ?? '—'}</td>
                      <td className="px-3 py-2.5">
                        <Badge tone={statusTone[p.status]}>
                          {t(`platform.payStatus.${p.status}`)}
                        </Badge>
                      </td>
                      <td className="tabular px-5 py-2.5 text-right font-semibold">
                        {formatSum(p.amount)}
                      </td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
            {payments.hasNextPage && (
              <div className="border-border border-t p-3 text-center">
                <Button
                  variant="ghost"
                  loading={payments.isFetchingNextPage}
                  onClick={() => void payments.fetchNextPage()}
                >
                  {t('platform.loadMore')}
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
