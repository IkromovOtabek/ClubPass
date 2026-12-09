'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, TicketPercent, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { formatSum, sumInputToTiyin } from '@/lib/money';
import { useClubMutation } from '@/lib/queries';
import { zonedToIso } from '@/lib/time';
import type { PromoCode } from '@/lib/types';
import { t } from '@/i18n';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Dialog,
  Empty,
  ErrorBox,
  Field,
  Input,
  Spinner,
  Switch,
} from '@/components/ui';

type Confirm = { text: string; run: () => void } | null;

function dateOnly(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}

/** Promo-kodlar: mijoz Mini App'da kiritadi, bonus balansga tushadi (bir kishiga bir marta). */
export function PromoCodesCard({ onConfirm }: { onConfirm: (c: Confirm) => void }) {
  const { club, base } = useClub();
  const [adding, setAdding] = useState(false);
  const promos = useQuery({
    queryKey: clubKey(club.id, 'promos'),
    queryFn: () => api<PromoCode[]>(base + '/promo-codes'),
  });
  const toggle = useClubMutation<PromoCode>(
    (p) => ({ path: `/promo-codes/${p.id}`, method: 'PATCH', body: { isActive: !p.isActive } }),
    { invalidate: ['promos'] },
  );
  const remove = useClubMutation<PromoCode>(
    (p) => ({ path: `/promo-codes/${p.id}`, method: 'DELETE' }),
    { invalidate: ['promos'], success: t('common.saved') },
  );
  // Sahifa ochilgan payt: muddati o'tganini belgilash uchun
  const [now] = useState(() => Date.now());

  return (
    <Card>
      <CardHeader
        title={t('promo.title')}
        icon={TicketPercent}
        tone="success"
        action={
          <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" />
            {t('common.add')}
          </Button>
        }
      />
      <div className="px-5 pb-4">
        <p className="text-muted-foreground mb-2 text-xs">{t('promo.hint')}</p>
        {promos.isPending && <Spinner />}
        {promos.isError && <ErrorBox error={promos.error} />}
        {promos.data?.length === 0 && <Empty>{t('common.empty')}</Empty>}
        <ul className="divide-border divide-y">
          {promos.data?.map((p) => {
            const expired = p.validTo !== null && Date.parse(p.validTo) <= now;
            const exhausted = p.maxUses !== null && p.usedCount >= p.maxUses;
            return (
              <li
                key={p.id}
                className={
                  'flex items-center gap-2 py-2 text-sm' + (p.isActive ? '' : ' opacity-60')
                }
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold">{p.code}</span>
                    {(expired || exhausted) && (
                      <Badge tone="red">{t(expired ? 'promo.expired' : 'promo.exhausted')}</Badge>
                    )}
                  </div>
                  <div className="text-muted-foreground text-xs">
                    {t('promo.used', {
                      n: p.usedCount,
                      max: p.maxUses ?? '∞',
                    })}
                    {p.validTo && ' · ' + t('promo.until', { date: dateOnly(p.validTo) })}
                  </div>
                </div>
                <span className="tabular font-semibold">{formatSum(p.amount)}</span>
                <Switch
                  checked={p.isActive}
                  disabled={toggle.isPending}
                  onChange={() => toggle.mutate(p)}
                  label={t('common.active')}
                />
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t('common.delete')}
                  onClick={() =>
                    onConfirm({
                      text: t('promo.deleteConfirm', { code: p.code }),
                      run: () => remove.mutate(p),
                    })
                  }
                >
                  <Trash2 className="text-danger h-4 w-4" />
                </Button>
              </li>
            );
          })}
        </ul>
      </div>
      {adding && <PromoDialog onClose={() => setAdding(false)} />}
    </Card>
  );
}

function PromoDialog({ onClose }: { onClose: () => void }) {
  const { club } = useClub();
  const [code, setCode] = useState('');
  const [amount, setAmount] = useState('');
  const [maxUses, setMaxUses] = useState('');
  const [validTo, setValidTo] = useState('');
  const tiyin = sumInputToTiyin(amount);
  const codeOk = /^[A-Z0-9_-]{3,32}$/.test(code);
  const usesOk = maxUses === '' || /^[1-9]\d{0,6}$/.test(maxUses);
  const valid = codeOk && !!tiyin && tiyin !== '0' && usesOk;

  const save = useClubMutation<void>(
    () => ({
      path: '/promo-codes',
      body: {
        code,
        amount: tiyin,
        maxUses: maxUses ? Number(maxUses) : null,
        // Tanlangan kun oxirigacha (klub vaqtida) amal qiladi
        validTo: validTo ? zonedToIso(validTo, '23:59', club.timezone) : null,
      },
    }),
    { invalidate: ['promos'], success: t('common.saved'), onSuccess: onClose },
  );

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('promo.add')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!valid} loading={save.isPending} onClick={() => save.mutate()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field
          label={t('promo.code')}
          hint={t('promo.codeHint')}
          error={code && !codeOk ? t('promo.codeHint') : null}
        >
          <Input
            className="font-mono uppercase"
            value={code}
            maxLength={32}
            placeholder="WELCOME"
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/\s/g, ''))}
          />
        </Field>
        <Field label={t('promo.amount')} error={amount && !tiyin ? t('common.invalidSum') : null}>
          <Input
            inputMode="decimal"
            value={amount}
            placeholder="10000"
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('promo.maxUses')} hint={t('promo.maxUsesHint')}>
            <Input
              inputMode="numeric"
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value.replace(/\D/g, ''))}
            />
          </Field>
          <Field label={t('promo.validTo')} hint={t('promo.validToHint')}>
            <Input type="date" value={validTo} onChange={(e) => setValidTo(e.target.value)} />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}
