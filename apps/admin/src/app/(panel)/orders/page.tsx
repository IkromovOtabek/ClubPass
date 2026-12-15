'use client';

import { ShoppingBag, Monitor } from 'lucide-react';
import { useState } from 'react';
import { formatDateTime, formatSum } from '@/lib/money';
import { useClubMutation, useOrders } from '@/lib/queries';
import type { OrderView } from '@/lib/types';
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
  IconTile,
  PageHeader,
  Spinner,
} from '@/components/ui';

const statusTone = {
  NEW: 'red',
  ACCEPTED: 'amber',
  DELIVERED: 'green',
  CANCELLED: 'neutral',
} as const;

/** Faol: hali yakunlanmagan yoki naqdi olinmagan buyurtmalar */
function isActive(o: OrderView): boolean {
  if (o.status === 'CANCELLED') return false;
  if (o.status === 'DELIVERED') return o.payMethod === 'CASH' && !o.paid;
  return true;
}

export default function OrdersPage() {
  const [tab, setTab] = useState<'active' | 'history'>('active');
  const orders = useOrders();
  const [cancelFor, setCancelFor] = useState<OrderView | null>(null);

  const list = (orders.data ?? []).filter((o) => (tab === 'active' ? isActive(o) : true));

  return (
    <>
      <PageHeader
        title={t('orders.title')}
        icon={ShoppingBag}
        actions={
          <div className="border-border bg-card flex rounded-xl border p-1">
            {(['active', 'history'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={cn(
                  'rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors',
                  tab === k
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t(k === 'active' ? 'orders.active' : 'orders.history')}
              </button>
            ))}
          </div>
        }
      />
      {orders.isPending && <Spinner />}
      {orders.isError && <ErrorBox error={orders.error} onRetry={() => void orders.refetch()} />}
      {orders.isSuccess && list.length === 0 && <Empty>{t('orders.empty')}</Empty>}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4">
        {list.map((o) => (
          <OrderCard key={o.id} order={o} onCancel={() => setCancelFor(o)} />
        ))}
      </div>
      {cancelFor && <CancelDialog order={cancelFor} onClose={() => setCancelFor(null)} />}
    </>
  );
}

function OrderCard({ order: o, onCancel }: { order: OrderView; onCancel: () => void }) {
  const act = useClubMutation<'accept' | 'deliver' | 'pay'>(
    (action) => ({ path: `/orders/${o.id}/action`, body: { action } }),
    { invalidate: ['orders', 'shift'] },
  );
  const canDeliver = o.status === 'NEW' || o.status === 'ACCEPTED';
  const canPay = o.payMethod === 'CASH' && !o.paid && o.status !== 'CANCELLED';
  const cancellable = canDeliver || (o.status === 'DELIVERED' && canPay);

  return (
    <Card
      className={cn(
        'relative flex flex-col gap-3 overflow-hidden p-4 pt-5',
        o.status === 'NEW' && 'border-danger/40',
      )}
    >
      <div
        className={cn(
          'absolute inset-x-0 top-0 h-1',
          o.status === 'NEW' ? 'bg-danger' : o.status === 'CANCELLED' ? 'bg-border' : 'bg-primary',
        )}
      />
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-3">
          <IconTile icon={Monitor} tone={o.status === 'NEW' ? 'danger' : 'primary'} size="sm" />
          <div>
            <div className="text-lg leading-tight font-bold">
              {t('pc.title', { n: o.pcNumber })}
            </div>
            <div className="text-muted-foreground text-xs">{formatDateTime(o.createdAt)}</div>
          </div>
        </div>
        <Badge tone={statusTone[o.status]}>{t(`orders.status.${o.status}`)}</Badge>
      </div>
      <ul className="flex flex-col gap-1 text-sm">
        {o.items.map((i, idx) => (
          <li key={idx} className="flex justify-between gap-2">
            <span>
              {i.name} × {i.qty}
            </span>
            <span className="tabular text-muted-foreground">
              {formatSum(BigInt(i.price) * BigInt(i.qty))}
            </span>
          </li>
        ))}
      </ul>
      {o.note && (
        <p className="bg-muted rounded px-2 py-1 text-sm">{t('orders.note', { note: o.note })}</p>
      )}
      {o.cancelReason && <p className="text-muted-foreground text-xs">{o.cancelReason}</p>}
      <div className="border-border flex items-center justify-between border-t pt-2 text-sm">
        <span className="flex items-center gap-2">
          {t(`orders.pay.${o.payMethod}`)}
          {o.status !== 'CANCELLED' && (
            <Badge tone={o.paid ? 'green' : 'amber'}>
              {o.paid ? t('orders.paid') : t('orders.unpaid')}
            </Badge>
          )}
        </span>
        <span className="tabular text-lg font-extrabold">{formatSum(o.total)}</span>
      </div>
      {(cancellable || canPay) && (
        <div className="flex flex-wrap gap-2">
          {o.status === 'NEW' && (
            <Button size="sm" loading={act.isPending} onClick={() => act.mutate('accept')}>
              {t('orders.accept')}
            </Button>
          )}
          {canDeliver && (
            <Button
              size="sm"
              variant={o.status === 'ACCEPTED' ? 'default' : 'outline'}
              loading={act.isPending}
              onClick={() => act.mutate('deliver')}
            >
              {t('orders.deliver')}
            </Button>
          )}
          {canPay && (
            <Button
              size="sm"
              variant="success"
              loading={act.isPending}
              onClick={() => act.mutate('pay')}
            >
              {t('orders.markPaid')}
            </Button>
          )}
          {cancellable && (
            <Button size="sm" variant="ghost" className="text-danger ml-auto" onClick={onCancel}>
              {t('orders.cancel')}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

function CancelDialog({ order, onClose }: { order: OrderView; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const cancel = useClubMutation<void>(
    () => ({
      path: `/orders/${order.id}/action`,
      body: { action: 'cancel', reason: reason.trim() },
    }),
    { invalidate: ['orders', 'shift'], onSuccess: onClose },
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('orders.cancel')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.close')}
          </Button>
          <Button
            variant="danger"
            loading={cancel.isPending}
            disabled={reason.trim().length < 3}
            onClick={() => cancel.mutate()}
          >
            {t('orders.cancel')}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm">
        {t(order.status === 'DELIVERED' ? 'orders.writeOffConfirm' : 'orders.cancelConfirm')}
      </p>
      <Field label={t('orders.cancelReason')} hint={t('common.reasonHint')}>
        <Input
          autoFocus
          value={reason}
          maxLength={200}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
    </Dialog>
  );
}
