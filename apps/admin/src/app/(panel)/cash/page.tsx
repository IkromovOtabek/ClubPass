'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { QrCode, Search, Wallet, History, UserPlus } from 'lucide-react';
import { api } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { formatDateTime, formatSum, sumInputToTiyin } from '@/lib/money';
import { useClubMutation, useShift } from '@/lib/queries';
import type { Customer, Shift, TopupResult } from '@/lib/types';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import {
  Button,
  Card,
  CardHeader,
  Dialog,
  Empty,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  Spinner,
} from '@/components/ui';
import { BlockGrid } from '@/components/block-grid';
import { useHasWallets, useOffline } from '@/lib/local-server';
import { AccessCodesCard } from './access-codes';
import { AdjustDialog, MovementDialog, ZReportDialog } from './cash-ops';

export default function CashPage() {
  const { isManager } = useClub();
  const shift = useShift();
  const wallets = useHasWallets();
  return (
    <>
      <PageHeader title={t('cash.title')} icon={Wallet} />
      <BlockGrid
        page="cash"
        blocks={[
          {
            id: 'shift',
            title: t('cash.shift'),
            span: 6,
            node: (
              <Card className="h-full">
                <CardHeader title={t('cash.shift')} icon={Wallet} tone="emerald" />
                <div className="px-5 pb-5">
                  {shift.isPending && <Spinner />}
                  {shift.isError && (
                    <ErrorBox error={shift.error} onRetry={() => void shift.refetch()} />
                  )}
                  {shift.isSuccess &&
                    (shift.data ? <CurrentShift shift={shift.data} /> : <OpenShiftForm />)}
                </div>
              </Card>
            ),
          },
          // Mijoz hamyoni bulutda — internetsiz klubda faqat glavniy bulutga bog'langan bo'lsa
          ...(!wallets
            ? []
            : [
                {
                  id: 'topup',
                  title: t('topup.title'),
                  span: 6,
                  node: <TopupCard hasShift={!!shift.data} />,
                },
              ]),
          {
            id: 'codes',
            title: t('codes.title'),
            span: 6,
            node: <AccessCodesCard hasShift={!!shift.data} />,
          },
          ...(isManager
            ? [{ id: 'history', title: t('cash.history'), span: 12, node: <ShiftHistory /> }]
            : []),
        ]}
      />
    </>
  );
}

function OpenShiftForm() {
  const [cash, setCash] = useState('0');
  const tiyin = sumInputToTiyin(cash);
  const open = useClubMutation<void>(() => ({ path: '/shifts', body: { openingCash: tiyin } }), {
    invalidate: ['shift'],
    success: t('common.saved'),
  });
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (tiyin) open.mutate();
      }}
    >
      <p className="text-muted-foreground text-sm">{t('cash.noShift')}</p>
      <Field label={t('cash.openingCash')} error={tiyin ? null : t('common.invalidSum')}>
        <Input inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} />
      </Field>
      <Button type="submit" disabled={!tiyin} loading={open.isPending}>
        {t('cash.openShift')}
      </Button>
    </form>
  );
}

function ShiftLines({ shift }: { shift: Shift }) {
  const lines: [string, string, boolean?][] = [
    [t('cash.line.opening'), shift.openingCash],
    [t('cash.line.sessions', { n: shift.cashSessionCount }), shift.cashSessions],
    [t('cash.line.orders', { n: shift.cashOrderCount }), shift.cashOrders],
    [t('cash.line.topups'), shift.cashTopups],
  ];
  if (shift.deposits !== '0') lines.push([t('cash.line.deposits'), shift.deposits]);
  if (shift.withdrawals !== '0') lines.push([t('cash.line.withdrawals'), '-' + shift.withdrawals]);
  lines.push([t('cash.line.expected'), shift.expectedCash, true]);
  if (shift.countedCash !== null) lines.push([t('cash.line.counted'), shift.countedCash, true]);
  return (
    <dl className="flex flex-col gap-1.5 text-sm">
      {lines.map(([label, value, strong]) => (
        <div
          key={label}
          className={cn(
            'flex justify-between',
            strong && 'border-border border-t pt-1.5 font-semibold',
          )}
        >
          <dt>{label}</dt>
          <dd className="tabular">{formatSum(value)}</dd>
        </div>
      ))}
      {shift.difference !== null && (
        <div className="flex justify-between font-semibold">
          <dt>{t('cash.line.difference')}</dt>
          <dd
            className={cn(
              'tabular',
              BigInt(shift.difference) < 0n && 'text-danger',
              BigInt(shift.difference) > 0n && 'text-success',
            )}
          >
            {formatSum(shift.difference)}
          </dd>
        </div>
      )}
    </dl>
  );
}

function CurrentShift({ shift }: { shift: Shift }) {
  const { isManager } = useClub();
  const [closing, setClosing] = useState(false);
  const [movement, setMovement] = useState<'deposit' | 'withdraw' | null>(null);
  const [report, setReport] = useState(false);
  const blocked = shift.activeCashSessions > 0 || shift.unpaidCashOrders > 0;
  return (
    <div className="flex flex-col gap-4">
      <div className="text-muted-foreground text-sm">
        {t('cash.openedAt', { t: formatDateTime(shift.openedAt) })}
      </div>
      <ShiftLines shift={shift} />
      <p className="text-muted-foreground text-xs">
        {t('cash.walletOrders', { sum: formatSum(shift.walletOrders) })}
      </p>
      {blocked && (
        <p className="bg-warning/10 text-warning-foreground rounded px-3 py-2 text-sm">
          {t('cash.blockers', { s: shift.activeCashSessions, o: shift.unpaidCashOrders })}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => setMovement('deposit')}>
          {t('cash.deposit')}
        </Button>
        {isManager && (
          <Button size="sm" variant="outline" onClick={() => setMovement('withdraw')}>
            {t('cash.withdraw')}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={() => setReport(true)}>
          {t('cash.zReport')}
        </Button>
      </div>
      <Button variant="outline" disabled={blocked} onClick={() => setClosing(true)}>
        {t('cash.closeShift')}
      </Button>
      {closing && <CloseShiftDialog shift={shift} onClose={() => setClosing(false)} />}
      {movement && <MovementDialog type={movement} onClose={() => setMovement(null)} />}
      {report && <ZReportDialog shiftId={shift.id} onClose={() => setReport(false)} />}
    </div>
  );
}

function CloseShiftDialog({ shift, onClose }: { shift: Shift; onClose: () => void }) {
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const tiyin = sumInputToTiyin(counted);
  const close = useClubMutation<void, Shift>(
    () => ({
      path: `/shifts/${shift.id}/close`,
      body: { countedCash: tiyin, ...(note.trim() && { note: note.trim() }) },
    }),
    {
      invalidate: ['shift'],
      success: (s) => t('cash.closed', { sum: formatSum(s.difference ?? '0') }),
      onSuccess: onClose,
    },
  );
  const diff = tiyin ? BigInt(tiyin) - BigInt(shift.expectedCash) : null;
  // Kassada farq bo'lsa — izoh majburiy (server ham tekshiradi)
  const noteRequired = diff !== null && diff !== 0n;
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('cash.closeShift')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            disabled={!tiyin || (noteRequired && note.trim().length < 3)}
            loading={close.isPending}
            onClick={() => close.mutate()}
          >
            {t('cash.closeShift')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex justify-between text-sm font-semibold">
          <span>{t('cash.line.expected')}</span>
          <span className="tabular">{formatSum(shift.expectedCash)}</span>
        </div>
        <Field
          label={t('cash.counted')}
          error={counted && !tiyin ? t('common.invalidSum') : null}
          hint={diff !== null ? `${t('cash.line.difference')}: ${formatSum(diff)}` : undefined}
        >
          <Input
            inputMode="decimal"
            autoFocus
            value={counted}
            onChange={(e) => setCounted(e.target.value)}
          />
        </Field>
        <Field
          label={noteRequired ? t('cash.diffReason') : t('cash.note')}
          hint={noteRequired ? t('common.reasonHint') : undefined}
        >
          <Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

function TopupCard({ hasShift }: { hasShift: boolean }) {
  const { club, base, isManager } = useClub();
  // Glavniyda qo'lda tuzatish yo'q: klub zaxirasi bulutda
  const offline = useOffline();
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Customer | null>(null);
  const [amount, setAmount] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [consentQr, setConsentQr] = useState(false);
  // Bitta to'ldirish uchun bitta ID: takroriy bosish ikkinchi marta pul qo'shmaydi
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());

  const results = useQuery({
    queryKey: clubKey(club.id, 'customers', search),
    queryFn: () => api<Customer[]>(base + '/customers', { query: { q: search } }),
    enabled: search.length >= 2,
  });
  const tiyin = sumInputToTiyin(amount);
  const topup = useClubMutation<void, TopupResult>(
    () => ({
      path: `/customers/${selected!.id}/topup`,
      body: { amount: tiyin, requestId },
    }),
    {
      invalidate: ['shift', 'customers'],
      success: (r) => t('topup.done', { sum: formatSum(r.customer.balance) }),
      onSuccess: (r) => {
        setSelected(r.customer);
        setAmount('');
        setConfirm(false);
        setRequestId(crypto.randomUUID());
      },
    },
  );

  const name = (c: Customer) => c.firstName ?? t('topup.noName');

  return (
    <Card>
      <CardHeader title={t('topup.title')} icon={UserPlus} tone="success" />
      <div className="flex flex-col gap-3 px-5 pb-5">
        {!hasShift && (
          <p className="bg-warning/10 text-warning-foreground rounded px-3 py-2 text-sm">
            {t('topup.needShift')}
          </p>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            setSelected(null);
            setSearch(q.trim());
          }}
        >
          <Input placeholder={t('topup.search')} value={q} onChange={(e) => setQ(e.target.value)} />
          <Button type="submit" variant="sky" aria-label={t('topup.search')}>
            <Search className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            aria-label={t('topup.consentQr')}
            title={t('topup.consentQr')}
            onClick={() => setConsentQr(true)}
          >
            <QrCode className="h-4 w-4" />
          </Button>
        </form>
        {results.isFetching && <Spinner className="py-4" />}
        {results.isError && <ErrorBox error={results.error} />}
        {results.isSuccess && !selected && results.data.length === 0 && (
          <div className="flex flex-col items-center gap-2">
            <Empty>{t('topup.notFound')}</Empty>
            <Button variant="outline" onClick={() => setConsentQr(true)}>
              <QrCode className="h-4 w-4" />
              {t('topup.consentQr')}
            </Button>
          </div>
        )}
        {!selected && results.data && results.data.length > 0 && (
          <ul className="border-border divide-border divide-y rounded-md border">
            {results.data.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="hover:bg-muted flex w-full items-center justify-between px-3 py-2 text-left text-sm"
                  onClick={() => {
                    setSelected(c);
                    setRequestId(crypto.randomUUID());
                  }}
                >
                  <span>
                    <span className="font-medium">{name(c)}</span>
                    <span className="text-muted-foreground ml-2">
                      {c.phone ?? 'ID ' + c.telegramId}
                    </span>
                  </span>
                  <span className="tabular text-muted-foreground">
                    {formatSum(c.balance)}
                    {c.bonusBalance !== '0' &&
                      ' + ' + t('topup.bonus', { sum: formatSum(c.bonusBalance) })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {selected && (
          <div className="bg-muted flex flex-col gap-3 rounded-md p-3">
            <div className="flex items-center justify-between text-sm">
              <div>
                <div className="font-medium">{name(selected)}</div>
                <div className="text-muted-foreground">
                  {selected.phone ?? 'ID ' + selected.telegramId}
                </div>
              </div>
              <div className="tabular font-semibold">
                {t('topup.balance', { sum: formatSum(selected.balance) })}
              </div>
            </div>
            <Field
              label={t('topup.amount')}
              error={amount && !tiyin ? t('common.invalidSum') : null}
            >
              <Input
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setSelected(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                className="flex-1"
                disabled={!tiyin || !hasShift}
                onClick={() => setConfirm(true)}
              >
                {t('topup.submit')}
              </Button>
            </div>
            {isManager && !offline && (
              <Button variant="ghost" size="sm" onClick={() => setAdjusting(true)}>
                {t('adjust.title')}
              </Button>
            )}
          </div>
        )}
      </div>
      {adjusting && selected && (
        <AdjustDialog
          customer={selected}
          onDone={setSelected}
          onClose={() => setAdjusting(false)}
        />
      )}
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={t('common.confirm')}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirm(false)}>
              {t('common.cancel')}
            </Button>
            <Button loading={topup.isPending} onClick={() => topup.mutate()}>
              {t('topup.submit')}
            </Button>
          </>
        }
      >
        {selected && tiyin && (
          <p className="text-sm">
            {t('topup.confirm', { name: name(selected), sum: formatSum(tiyin) })}
          </p>
        )}
      </Dialog>
      {consentQr && (
        <ConsentQrDialog
          onClose={() => {
            setConsentQr(false);
            // Mijoz ruxsat bergan bo'lsa, shu qidiruv endi uni topadi
            if (search.length >= 2) void results.refetch();
          }}
        />
      )}
    </Card>
  );
}

/** Mijoz telefonida skanerlaydi → Mini App shu klubga ruxsat berish oynasini ochadi. */
function ConsentQrDialog({ onClose }: { onClose: () => void }) {
  const { club, base } = useClub();
  const [qr, setQr] = useState<string | null>(null);
  const link = useQuery({
    queryKey: clubKey(club.id, 'customers', 'consent-link'),
    queryFn: () => api<{ url: string }>(base + '/customers/consent-link'),
    staleTime: Infinity,
  });
  const url = link.data?.url;
  useEffect(() => {
    if (!url) return;
    let alive = true;
    void QRCode.toDataURL(url, { margin: 1, width: 360 }).then((d) => alive && setQr(d));
    return () => {
      alive = false;
    };
  }, [url]);
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('topup.consentQr')}
      footer={<Button onClick={onClose}>{t('common.close')}</Button>}
    >
      <div className="flex flex-col items-center gap-3">
        <p className="text-muted-foreground text-sm">{t('topup.consentHint')}</p>
        {link.isError && <ErrorBox error={link.error} />}
        {qr ? (
          <img src={qr} alt={t('topup.consentQr')} className="h-60 w-60 rounded bg-white p-2" />
        ) : (
          !link.isError && <Spinner className="py-10" />
        )}
      </div>
    </Dialog>
  );
}

function ShiftHistory() {
  const { club, base } = useClub();
  const [report, setReport] = useState<string | null>(null);
  const shifts = useQuery({
    queryKey: clubKey(club.id, 'shift', 'history'),
    queryFn: () => api<Shift[]>(base + '/shifts', { query: { limit: 30 } }),
  });
  return (
    <Card>
      <CardHeader title={t('cash.history')} icon={History} tone="violet" />
      <div className="overflow-x-auto px-5 pb-5">
        {shifts.isPending && <Spinner />}
        {shifts.isError && <ErrorBox error={shifts.error} />}
        {shifts.data && (
          <table className="w-full text-sm">
            <thead className="text-muted-foreground text-left text-xs">
              <tr>
                <th className="py-2 font-medium">{t('cash.col.opened')}</th>
                <th className="py-2 font-medium">{t('cash.col.closed')}</th>
                <th className="py-2 text-right font-medium">{t('cash.col.expected')}</th>
                <th className="py-2 text-right font-medium">{t('cash.col.counted')}</th>
                <th className="py-2 text-right font-medium">{t('cash.col.diff')}</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {shifts.data.map((s) => (
                <tr key={s.id}>
                  <td className="py-2">{formatDateTime(s.openedAt)}</td>
                  <td className="py-2">
                    {s.closedAt ? formatDateTime(s.closedAt) : t('cash.stillOpen')}
                  </td>
                  <td className="tabular py-2 text-right">{formatSum(s.expectedCash)}</td>
                  <td className="tabular py-2 text-right">
                    {s.countedCash ? formatSum(s.countedCash) : '—'}
                  </td>
                  <td
                    className={cn(
                      'tabular py-2 text-right',
                      s.difference && BigInt(s.difference) < 0n && 'text-danger',
                    )}
                  >
                    {s.difference ? formatSum(s.difference) : '—'}
                  </td>
                  <td className="py-2 pl-2 text-right">
                    <Button size="sm" variant="ghost" onClick={() => setReport(s.id)}>
                      Z
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {report && <ZReportDialog shiftId={report} onClose={() => setReport(null)} />}
    </Card>
  );
}
