'use client';

import { useQuery } from '@tanstack/react-query';
import { Bell, Coffee, Gamepad2, History, Power, ShoppingBag, Timer, Wallet } from 'lucide-react';
import { api } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { useFeed, type FeedKind } from '@/lib/feed';
import { formatSum, isoDay } from '@/lib/money';
import type { Report } from '@/lib/types';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import { Card, StatCard } from '@/components/ui';

const FEED_ICON: Record<FeedKind, { icon: typeof Bell; cls: string }> = {
  order: { icon: ShoppingBag, cls: 'text-primary' },
  call: { icon: Bell, cls: 'text-hot' },
  timeOver: { icon: Timer, cls: 'text-hot' },
  selfEnded: { icon: History, cls: 'text-muted-foreground' },
  pcOn: { icon: Power, cls: 'text-success' },
  pcOff: { icon: Power, cls: 'text-muted-foreground' },
};

function useDayReport(day: string) {
  const { club, base } = useClub();
  return useQuery({
    queryKey: clubKey(club.id, 'report', day, day),
    queryFn: () => api<Report>(base + '/reports/summary', { query: { from: day, to: day } }),
    refetchInterval: 60_000,
  });
}

/** Zal tepasida egasi/admin uchun: bugungi tushum, soatlik grafik va jonli hodisalar */
export function OwnerOverview({ inUse, total }: { inUse: number; total: number }) {
  const { club } = useClub();
  const today = useDayReport(isoDay());
  const yesterday = useDayReport(isoDay(-1));
  const feed = useFeed(club.id);
  const tt = today.data?.totals;
  const bar = tt ? BigInt(tt.walletOrders) + BigInt(tt.cashOrders) : null;
  const hours = today.data?.hours ?? [];
  const max = hours.reduce((m, h) => (BigInt(h.revenue) > m ? BigInt(h.revenue) : m), 0n);
  const peak = hours.find((h) => max > 0n && BigInt(h.revenue) === max);
  const nowHour = new Date().getHours();
  const dash = '—';

  return (
    <div className="flex flex-col gap-4">
      <div className="@container">
        <div className="grid grid-cols-2 gap-3 @3xl:grid-cols-4">
          <StatCard
            icon={Wallet}
            label={t('owner.revenue')}
            value={tt ? formatSum(tt.revenue) : dash}
            hint={
              yesterday.data
                ? t('owner.yesterday', { sum: formatSum(yesterday.data.totals.revenue) })
                : undefined
            }
          />
          <StatCard
            icon={Gamepad2}
            tone="violet"
            label={t('owner.busy')}
            value={`${inUse} / ${total}`}
            hint={total ? t('owner.load', { p: Math.round((inUse / total) * 100) }) : undefined}
          />
          <StatCard
            icon={Coffee}
            tone="amber"
            label={t('owner.bar')}
            value={bar !== null ? formatSum(bar) : dash}
          />
          <StatCard
            icon={History}
            tone="success"
            label={t('owner.sessions')}
            value={tt ? String(tt.sessionCount) : dash}
          />
        </div>
      </div>
      <div className="flex flex-wrap gap-4">
        <Card className="min-w-0 flex-[3_1_420px] p-4">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-bold">{t('owner.hourly')}</h2>
            {peak && (
              <span className="text-muted-foreground text-xs">
                {t('owner.peak', { h: String(peak.hour).padStart(2, '0'), sum: formatSum(max) })}
              </span>
            )}
          </div>
          <div className="flex h-32 items-end gap-1" role="img" aria-label={t('owner.hourly')}>
            {hours.map((h) => {
              const v = BigInt(h.revenue);
              const pct = max > 0n ? Number((v * 100n) / max) : 0;
              return (
                <div
                  key={h.hour}
                  title={`${String(h.hour).padStart(2, '0')}:00 · ${formatSum(h.revenue)}`}
                  className="flex h-full flex-1 flex-col justify-end"
                >
                  <div
                    className={cn(
                      'rounded-t-sm',
                      v === max && max > 0n
                        ? 'bg-hot arena:shadow-[0_0_12px_rgba(255,62,165,0.5)]'
                        : h.hour === nowHour
                          ? 'bg-primary'
                          : 'bg-primary/45',
                    )}
                    style={{ height: `${Math.max(pct, v > 0n ? 4 : 1)}%` }}
                  />
                </div>
              );
            })}
          </div>
          <div className="text-muted-foreground mt-1.5 flex justify-between text-[11px]">
            {[0, 6, 12, 18, 23].map((h) => (
              <span key={h}>{String(h).padStart(2, '0')}:00</span>
            ))}
          </div>
        </Card>
        <Card className="min-w-0 flex-[2_1_280px] p-4">
          <h2 className="mb-2 flex items-center gap-2 text-base font-bold">
            <span className="bg-hot h-2 w-2 animate-pulse rounded-full motion-reduce:animate-none" />
            {t('owner.live')}
          </h2>
          {feed.length === 0 ? (
            <div className="text-muted-foreground py-6 text-center text-sm">
              {t('owner.liveEmpty')}
            </div>
          ) : (
            <ul className="flex max-h-40 flex-col overflow-y-auto">
              {feed.map((f) => {
                const ic = FEED_ICON[f.kind];
                return (
                  <li
                    key={f.id}
                    className="border-border flex items-center gap-3 border-b py-1.5 text-sm last:border-0"
                  >
                    <ic.icon className={cn('h-4 w-4 shrink-0', ic.cls)} />
                    <span className="min-w-0 flex-1 truncate">{f.text}</span>
                    <span className="tabular text-muted-foreground text-xs">
                      {new Date(f.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
