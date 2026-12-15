'use client';

import { useMemo, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { formatSum } from '@/lib/money';
import { useClubMutation, useMenu } from '@/lib/queries';
import type { AdminSession, MenuItem, Pc } from '@/lib/types';
import { cn } from '@/lib/cn';
import { Button, Dialog, Field, Input, Spinner } from '@/components/ui';
import { t } from '@/i18n';
import { SessionOrderList, useSessionOrders } from './session-orders';

/** Sotuvda bormi: oddiy mahsulot — qoldig'i, combo — har bir qismi yetadimi */
function available(item: MenuItem): boolean {
  if (!item.isActive) return false;
  if (item.components.length > 0) {
    return item.components.every((c) => c.item.stock === null || c.item.stock >= c.qty);
  }
  return item.stock === null || item.stock > 0;
}

/**
 * Admin PC'dagi mijozga buyurtma yozadi. To'lov sessiya turidan (server hal qiladi):
 * hamyon sessiyasi — hamyondan darhol, naqd/bepul — naqd (yetkazganda "to'landi").
 */
export function PcOrderDialog({
  pc,
  session,
  onClose,
}: {
  pc: Pc;
  session: AdminSession;
  onClose: () => void;
}) {
  const menu = useMenu();
  const orders = useSessionOrders(session.id);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [note, setNote] = useState('');

  const categories = useMemo(
    () =>
      (menu.data ?? [])
        .filter((c) => c.isActive)
        .map((c) => ({ ...c, items: c.items.filter(available) }))
        .filter((c) => c.items.length > 0),
    [menu.data],
  );
  const items = useMemo(
    () => new Map(categories.flatMap((c) => c.items.map((i) => [i.id, i]))),
    [categories],
  );
  const lines = Object.entries(cart).filter(([id, q]) => q > 0 && items.has(id));
  const total = lines.reduce((s, [id, q]) => s + BigInt(items.get(id)!.price) * BigInt(q), 0n);

  const add = (id: string, d: number) =>
    setCart((c) => ({ ...c, [id]: Math.min(20, Math.max(0, (c[id] ?? 0) + d)) }));

  const submit = useClubMutation<void>(
    () => ({
      path: `/pcs/${pc.id}/orders`,
      body: {
        items: lines.map(([menuItemId, qty]) => ({ menuItemId, qty })),
        ...(note.trim() && { note: note.trim() }),
      },
    }),
    {
      invalidate: ['orders', 'menu', 'activeSessions'],
      success: t('pcOrder.sent', { n: pc.number }),
      onSuccess: onClose,
    },
  );

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('pcOrder.title', { n: pc.number })}
      className="max-w-xl"
      footer={
        <>
          <span className="mr-auto self-center text-sm">
            {t('pcOrder.total')}: <b className="tabular">{formatSum(total)}</b>
          </span>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            disabled={lines.length === 0}
            loading={submit.isPending}
            onClick={() => submit.mutate()}
          >
            {t('pcOrder.submit')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div
          className={cn(
            'rounded-lg px-3 py-2 text-sm',
            session.payMode === 'WALLET'
              ? 'bg-primary/10 text-primary'
              : 'bg-warning/12 text-warning-foreground',
          )}
        >
          {session.payMode === 'WALLET' ? t('pcOrder.payWallet') : t('pcOrder.payCash')}
        </div>

        {menu.isPending ? (
          <Spinner />
        ) : categories.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('pcOrder.empty')}</p>
        ) : (
          <div className="flex max-h-[40vh] flex-col gap-3 overflow-y-auto pr-1">
            {categories.map((c) => (
              <section key={c.id}>
                <h3 className="text-muted-foreground mb-1.5 text-xs font-bold uppercase">
                  {c.name}
                </h3>
                <div className="flex flex-col gap-1">
                  {c.items.map((i) => {
                    const q = cart[i.id] ?? 0;
                    return (
                      <div
                        key={i.id}
                        className={cn(
                          'flex items-center gap-2 rounded-lg border px-2.5 py-1.5',
                          q > 0 ? 'border-primary bg-primary/5' : 'border-border',
                        )}
                      >
                        <span className="min-w-0 flex-1 truncate text-sm">{i.name}</span>
                        <span className="tabular text-muted-foreground text-sm">
                          {formatSum(i.price)}
                        </span>
                        <Button
                          size="icon"
                          variant="outline"
                          aria-label="−"
                          disabled={q === 0}
                          onClick={() => add(i.id, -1)}
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </Button>
                        <span className="tabular w-5 text-center text-sm font-bold">{q}</span>
                        <Button
                          size="icon"
                          variant="outline"
                          aria-label="+"
                          onClick={() => add(i.id, 1)}
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}

        <Field label={t('pcOrder.note')}>
          <Input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>

        <section>
          <h3 className="mb-1.5 text-sm font-semibold">{t('pcOrder.sessionOrders')}</h3>
          {orders.isPending ? <Spinner /> : <SessionOrderList orders={orders.data ?? []} />}
        </section>
      </div>
    </Dialog>
  );
}
