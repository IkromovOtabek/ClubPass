'use client';

import { useQueries, useQuery } from '@tanstack/react-query';
import type { OrderView } from '@clubpass/shared';
import { api } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { formatSum } from '@/lib/money';
import { clubHm } from '@/lib/time';
import { cn } from '@/lib/cn';
import { Badge } from '@/components/ui';
import { t } from '@/i18n';

/** Kalit `orders` bilan boshlanadi — WS `order.updated` bularni ham yangilaydi */
const sessionOrdersQuery = (clubId: string, base: string, sessionId: string) => ({
  queryKey: clubKey(clubId, 'orders', 'session', sessionId),
  queryFn: () => api<OrderView[]>(base + '/orders', { query: { sessionId, limit: 100 } }),
});

export function useSessionOrders(sessionId: string | undefined) {
  const { club, base } = useClub();
  return useQuery({
    ...sessionOrdersQuery(club.id, base, sessionId ?? ''),
    enabled: !!sessionId,
  });
}

/** Bir nechta sessiya buyurtmalari (ommaviy yopish): sessionId → buyurtmalar */
export function useOrdersBySession(sessionIds: string[]) {
  const { club, base } = useClub();
  return useQueries({
    queries: sessionIds.map((id) => sessionOrdersQuery(club.id, base, id)),
    combine: (results) => ({
      pending: results.some((r) => r.isPending),
      bySession: new Map(sessionIds.map((id, i) => [id, results[i]?.data ?? []])),
    }),
  });
}

/** Naqd, to'lanmagan va bekor qilinmagan — yopishdan oldin pulini olish kerak */
export function isUnpaidCash(o: OrderView): boolean {
  return o.payMethod === 'CASH' && !o.paid && o.status !== 'CANCELLED';
}

export function unpaidCashTotal(orders: OrderView[]): bigint {
  return orders.filter(isUnpaidCash).reduce((s, o) => s + BigInt(o.total), 0n);
}

/** Sessiya buyurtmalari: yozilgan vaqti, tarkibi, summasi, holati va to'lovi */
export function SessionOrderList({ orders }: { orders: OrderView[] }) {
  const { club } = useClub();
  if (orders.length === 0) {
    return <p className="text-muted-foreground text-xs">{t('pcOrder.noOrders')}</p>;
  }
  return (
    <ul className="flex flex-col gap-1.5">
      {orders.map((o) => {
        const unpaid = isUnpaidCash(o);
        const cancelled = o.status === 'CANCELLED';
        return (
          <li
            key={o.id}
            className={cn(
              'flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-sm',
              unpaid ? 'border-danger/40 bg-danger/5' : 'border-border',
              cancelled && 'opacity-60',
            )}
          >
            <span className="tabular text-muted-foreground w-11 shrink-0 pt-px text-xs font-semibold">
              {clubHm(o.createdAt, club.timezone)}
            </span>
            <span className="min-w-0 flex-1">
              <span className={cn('block', cancelled && 'line-through')}>
                {o.items.map((i) => `${i.name} ×${i.qty}`).join(', ')}
              </span>
              <span className="text-muted-foreground flex flex-wrap gap-x-2 text-xs">
                <span>{t(`orders.status.${o.status}`)}</span>
                <span>{t(`orders.pay.${o.payMethod}`)}</span>
                {o.byStaff && <span>{t('pcOrder.byStaff')}</span>}
              </span>
            </span>
            <span className="flex shrink-0 flex-col items-end gap-0.5">
              <span className="tabular font-semibold">{formatSum(o.total)}</span>
              {!cancelled && (
                <Badge tone={o.paid ? 'green' : 'red'}>
                  {o.paid ? t('orders.paid') : t('orders.unpaid')}
                </Badge>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
