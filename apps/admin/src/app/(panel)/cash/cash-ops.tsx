'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { api } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { formatDateTime, formatSum, sumInputToTiyin } from '@/lib/money';
import { useClubMutation } from '@/lib/queries';
import type { Customer, Shift } from '@/lib/types';
import { t } from '@/i18n';
import { Button, Dialog, ErrorBox, Field, Input, Spinner } from '@/components/ui';

type MovementType = 'deposit' | 'withdraw';

/** Kassaga pul qo'shish (razmen) yoki kassadan olish (inkassatsiya, xarajat) — sabab bilan. */
export function MovementDialog({ type, onClose }: { type: MovementType; onClose: () => void }) {
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const tiyin = sumInputToTiyin(amount);
  const save = useClubMutation<void>(
    () => ({ path: `/shifts/current/${type}`, body: { amount: tiyin, reason: reason.trim() } }),
    { invalidate: ['shift'], success: t('common.saved'), onSuccess: onClose },
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={type === 'deposit' ? t('cash.deposit') : t('cash.withdraw')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant={type === 'withdraw' ? 'danger' : 'default'}
            disabled={!tiyin || tiyin === '0' || reason.trim().length < 3}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('common.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-muted-foreground text-sm">
          {type === 'deposit' ? t('cash.depositHint') : t('cash.withdrawHint')}
        </p>
        <Field
          label={t('cash.movementAmount')}
          error={amount && !tiyin ? t('common.invalidSum') : null}
        >
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label={t('common.reason')} hint={t('common.reasonHint')}>
          <Input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

interface ZReport extends Shift {
  club: { name: string; address: string | null };
  deposits: string;
  withdrawals: string;
  openedBy: { login: string | null; firstName: string | null } | null;
  closedBy: { login: string | null; firstName: string | null } | null;
  movements: {
    id: string;
    type: 'DEPOSIT' | 'WITHDRAW';
    amount: string;
    reason: string;
    createdAt: string;
    staff: { login: string | null; firstName: string | null };
  }[];
  topups: { id: string; amount: string; createdAt: string }[];
  walletSessions: string;
}

const who = (u: { login: string | null; firstName: string | null } | null) =>
  u ? (u.firstName ?? u.login ?? '—') : '—';

/** Z-hisobot: smena yakuni (chop etish mumkin — faqat hisobot qog'ozga chiqadi). */
export function ZReportDialog({ shiftId, onClose }: { shiftId: string; onClose: () => void }) {
  const { club, base } = useClub();
  const report = useQuery({
    queryKey: clubKey(club.id, 'shift', 'report', shiftId),
    queryFn: () => api<ZReport>(base + '/shifts/' + shiftId + '/report'),
  });
  const r = report.data;
  const rows: [string, string][] = r
    ? [
        [t('cash.line.opening'), r.openingCash],
        [t('cash.line.sessions', { n: r.cashSessionCount }), r.cashSessions],
        [t('cash.line.orders', { n: r.cashOrderCount }), r.cashOrders],
        [t('cash.line.topups') + ' (' + r.topups.length + ')', r.cashTopups],
        [t('cash.line.deposits'), r.deposits],
        [t('cash.line.withdrawals'), '-' + r.withdrawals],
      ]
    : [];
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('cash.zReport')}
      className="max-w-lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.close')}
          </Button>
          <Button disabled={!r} onClick={() => window.print()} variant="slate">
            <Printer className="h-4 w-4" />
            {t('cash.print')}
          </Button>
        </>
      }
    >
      {report.isPending && <Spinner />}
      {report.isError && <ErrorBox error={report.error} />}
      {r && (
        <div className="print-area flex flex-col gap-3 text-sm">
          <div className="text-center">
            <div className="text-base font-bold">{r.club.name}</div>
            {r.club.address && (
              <div className="text-muted-foreground text-xs">{r.club.address}</div>
            )}
            <div className="mt-1 font-semibold">{t('cash.zReport')}</div>
          </div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs">
            <dt className="text-muted-foreground">{t('cash.col.opened')}</dt>
            <dd className="text-right">
              {formatDateTime(r.openedAt)} · {who(r.openedBy)}
            </dd>
            <dt className="text-muted-foreground">{t('cash.col.closed')}</dt>
            <dd className="text-right">
              {r.closedAt
                ? formatDateTime(r.closedAt) + ' · ' + who(r.closedBy)
                : t('cash.stillOpen')}
            </dd>
          </dl>
          <dl className="border-border flex flex-col gap-1 border-y py-2">
            {rows.map(([label, value]) => (
              <div key={label} className="flex justify-between">
                <dt>{label}</dt>
                <dd className="tabular">{formatSum(value)}</dd>
              </div>
            ))}
            <div className="border-border mt-1 flex justify-between border-t pt-1 font-semibold">
              <dt>{t('cash.line.expected')}</dt>
              <dd className="tabular">{formatSum(r.expectedCash)}</dd>
            </div>
            {r.countedCash !== null && (
              <div className="flex justify-between font-semibold">
                <dt>{t('cash.line.counted')}</dt>
                <dd className="tabular">{formatSum(r.countedCash)}</dd>
              </div>
            )}
            {r.difference !== null && (
              <div className="flex justify-between font-semibold">
                <dt>{t('cash.line.difference')}</dt>
                <dd className="tabular">{formatSum(r.difference)}</dd>
              </div>
            )}
          </dl>
          {r.note && <p className="text-xs">{t('audit.reason', { text: r.note })}</p>}
          {r.movements.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-semibold uppercase">{t('cash.movements')}</div>
              <ul className="flex flex-col gap-0.5 text-xs">
                {r.movements.map((m) => (
                  <li key={m.id} className="flex justify-between gap-2">
                    <span className="truncate">
                      {formatDateTime(m.createdAt)} · {who(m.staff)} · {m.reason}
                    </span>
                    <span className="tabular shrink-0">
                      {(m.type === 'WITHDRAW' ? '-' : '+') + formatSum(m.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="text-muted-foreground border-border border-t pt-2 text-xs">
            {t('cash.zWalletInfo', {
              sessions: formatSum(r.walletSessions),
              orders: formatSum(r.walletOrders),
            })}
          </div>
        </div>
      )}
    </Dialog>
  );
}

/** Mijoz hamyonini qo'lda tuzatish (egasi/administrator): + qaytarish, − ushlab qolish. */
export function AdjustDialog({
  customer,
  onDone,
  onClose,
}: {
  customer: Customer;
  onDone: (c: Customer) => void;
  onClose: () => void;
}) {
  const [sign, setSign] = useState<1 | -1>(1);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [requestId] = useState(() => crypto.randomUUID());
  const tiyin = sumInputToTiyin(amount);
  const save = useClubMutation<void, { customer: Customer }>(
    () => ({
      path: `/customers/${customer.id}/adjust`,
      body: { amount: (sign < 0 ? '-' : '') + tiyin, reason: reason.trim(), requestId },
    }),
    {
      invalidate: ['customers'],
      success: (r) => t('topup.done', { sum: formatSum(r.customer.balance) }),
      onSuccess: (r) => {
        onDone(r.customer);
        onClose();
      },
    },
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('adjust.title')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant={sign < 0 ? 'danger' : 'default'}
            disabled={!tiyin || tiyin === '0' || reason.trim().length < 3}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('common.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-muted-foreground text-sm">
          {t('adjust.hint', { sum: formatSum(customer.balance) })}
        </p>
        <div className="border-border grid grid-cols-2 gap-1 rounded-xl border p-1">
          {([1, -1] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setSign(v)}
              className={
                'rounded-lg py-1.5 text-sm font-semibold ' +
                (sign === v
                  ? v > 0
                    ? 'bg-success text-white'
                    : 'bg-danger text-white'
                  : 'text-muted-foreground')
              }
            >
              {v > 0 ? t('adjust.credit') : t('adjust.debit')}
            </button>
          ))}
        </div>
        <Field label={t('topup.amount')} error={amount && !tiyin ? t('common.invalidSum') : null}>
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label={t('common.reason')} hint={t('common.reasonHint')}>
          <Input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
