'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, ErrorBox, Field, Input } from '@/components/ui';
import { t } from '@/i18n';
import { api } from '@/lib/api';
import { formatSum, sumInputToTiyin } from '@/lib/money';
import type { PlatformClub } from '@/lib/types';

interface Settlement {
  gross: string;
  commission: string;
  payable: string;
  historicalGross: string;
}

export function WalletFinance({ club }: { club: PlatformClub }) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [balance, setBalance] = useState(club.walletFundingBalance);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [range, setRange] = useState<{ from: string; to: string }>();
  const tiyin = sumInputToTiyin(amount);
  const base = '/platform/clubs/' + club.id;
  const deposit = useMutation({
    mutationFn: () => api<{ walletFundingBalance: string }>(base + '/wallet-funding', {
      method: 'POST', body: { amount: tiyin, reason: reason.trim(), requestId },
    }),
    onSuccess: (result) => {
      setBalance(result.walletFundingBalance);
      setAmount('');
      setReason('');
      setRequestId(crypto.randomUUID());
      void qc.invalidateQueries({ queryKey: ['platform', 'clubs'] });
    },
  });
  const settlement = useQuery({
    queryKey: ['platform', 'settlement', club.id, range],
    queryFn: () => api<Settlement>(base + '/settlement', { query: range }),
    enabled: !!range,
  });

  function calculate(event: FormEvent) {
    event.preventDefault();
    const exclusiveEnd = new Date(end + 'T00:00:00');
    exclusiveEnd.setDate(exclusiveEnd.getDate() + 1);
    setRange({ from: new Date(start + 'T00:00:00').toISOString(), to: exclusiveEnd.toISOString() });
  }

  return (
    <div className="border-border mt-5 space-y-5 border-t pt-4">
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); deposit.mutate(); }}>
        <p className="text-sm font-semibold">{t('platform.walletReserve')} · {formatSum(balance)}</p>
        {club.status === 'ACTIVE' && (
          <>
            <Field label={t('platform.walletDeposit')} hint={t('platform.walletDepositHint')}>
              <Input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
            </Field>
            <Field label={t('platform.fundingReason')}>
              <Input value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} />
            </Field>
            <Button type="submit" variant="outline" loading={deposit.isPending}
              disabled={!tiyin || tiyin === '0' || reason.trim().length < 3}>
              {t('platform.recordDeposit')}
            </Button>
          </>
        )}
        {deposit.error && <ErrorBox error={deposit.error} />}
      </form>
      <form className="space-y-3" onSubmit={calculate}>
        <p className="text-sm font-semibold">{t('platform.settlement')}</p>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('platform.periodFrom')}>
            <Input type="date" value={start} onChange={(event) => setStart(event.target.value)} />
          </Field>
          <Field label={t('platform.periodTo')}>
            <Input type="date" value={end} min={start} onChange={(event) => setEnd(event.target.value)} />
          </Field>
        </div>
        <Button type="submit" variant="outline" loading={settlement.isFetching}
          disabled={!start || !end || end < start}>
          {t('platform.calculate')}
        </Button>
        {settlement.error && <ErrorBox error={settlement.error} />}
        {settlement.data && (
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <dt>{t('platform.settlementGross')}</dt><dd>{formatSum(settlement.data.gross)}</dd>
            <dt>{t('platform.commission')}</dt><dd>{formatSum(settlement.data.commission)}</dd>
            <dt>{t('platform.payable')}</dt><dd>{formatSum(settlement.data.payable)}</dd>
            <dt>{t('platform.historicalGross')}</dt><dd>{formatSum(settlement.data.historicalGross)}</dd>
          </dl>
        )}
      </form>
    </div>
  );
}
