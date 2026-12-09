'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { KeyRound, X } from 'lucide-react';
import { api } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { formatMinutes, formatSum, sumInputToTiyin } from '@/lib/money';
import { packageLength } from '@/lib/packages';
import { useClubMutation, usePackages, useShift } from '@/lib/queries';
import type { AccessCodeCreated, AccessCodeView } from '@/lib/types';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import { Button, Card, CardHeader, Dialog, Empty, Field, Input, Select } from '@/components/ui';

type Mode = 'amount' | 'minutes' | 'package';

function hm(iso: string): string {
  const d = new Date(iso);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

/** Yaratilgan kod — katta raqamlarda, bir marta ko'rsatiladi */
export function CodeDialog({ code, onClose }: { code: AccessCodeCreated; onClose: () => void }) {
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('codes.created')}
      footer={<Button onClick={onClose}>{t('common.close')}</Button>}
    >
      <div className="flex flex-col items-center gap-3 py-2 text-center">
        <div className="tabular font-mono text-5xl font-black tracking-[0.25em]">
          {code.code.slice(0, 3)} {code.code.slice(3)}
        </div>
        <p className="text-muted-foreground text-sm">
          {t('codes.createdHint', { time: hm(code.expiresAt) })}
        </p>
      </div>
    </Dialog>
  );
}

/**
 * Kassa: Telegram'i yo'q mijozga naqd kirish kodi. Pul hozir olinadi (smenaga), mijoz istalgan
 * bo'sh kompyuterda "Kod bilan kirish"da kiritadi. Ishlatilmagan naqd kod smenani yopishga to'sqinlik qiladi.
 */
export function AccessCodesCard({
  hasShift,
  embedded,
}: {
  hasShift: boolean;
  /** Dialog ichida (sidebar tugmasi) — karta va sarlavhasiz */
  embedded?: boolean;
}) {
  const { club, base } = useClub();
  const packages = usePackages();
  const [mode, setMode] = useState<Mode>('amount');
  const [amount, setAmount] = useState('');
  const [minutes, setMinutes] = useState('');
  const [packageId, setPackageId] = useState('');
  const [created, setCreated] = useState<AccessCodeCreated | null>(null);
  const codes = useQuery({
    queryKey: clubKey(club.id, 'accessCodes'),
    queryFn: () => api<AccessCodeView[]>(base + '/access-codes'),
    refetchInterval: 30_000,
  });
  const tiyin = sumInputToTiyin(amount);
  const min = Number(minutes);
  const valid =
    mode === 'amount'
      ? !!tiyin && tiyin !== '0'
      : mode === 'minutes'
        ? Number.isInteger(min) && min >= 1 && min <= 1440
        : !!packageId;
  const create = useClubMutation<void, AccessCodeCreated>(
    () => ({
      path: '/access-codes',
      body:
        mode === 'amount'
          ? { prepaidAmount: tiyin }
          : mode === 'minutes'
            ? { prepaidMinutes: min }
            : { packageId },
    }),
    {
      invalidate: ['accessCodes', 'shift'],
      onSuccess: (r) => {
        setCreated(r);
        setAmount('');
        setMinutes('');
      },
    },
  );
  const cancel = useClubMutation<string>((id) => ({ path: `/access-codes/${id}/cancel` }), {
    invalidate: ['accessCodes', 'shift'],
    success: t('codes.cancelled'),
  });
  const pkgName = new Map((packages.data ?? []).map((p) => [p.id, p]));
  const active = (packages.data ?? []).filter((p) => p.isActive);

  const body = (
    <div className={cn('flex flex-col gap-3', !embedded && 'px-5 pb-5')}>
      <p className="text-muted-foreground text-xs">{t('codes.hint')}</p>
      {!hasShift && (
        <p className="bg-warning/10 text-warning-foreground rounded px-3 py-2 text-sm">
          {t('topup.needShift')}
        </p>
      )}
      <div className="border-border grid grid-cols-3 gap-1 rounded-xl border p-1">
        {(['amount', 'minutes', 'package'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={cn(
              'rounded-lg py-1.5 text-sm font-semibold transition-colors',
              mode === m ? 'bg-primary text-white' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t(`hall.cashMode.${m}`)}
          </button>
        ))}
      </div>
      {mode === 'amount' && (
        <Field
          label={t('hall.prepaidAmountLabel')}
          error={amount && !tiyin ? t('common.invalidSum') : null}
        >
          <Input
            inputMode="decimal"
            value={amount}
            placeholder="10000"
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
      )}
      {mode === 'minutes' && (
        <Field label={t('hall.prepaidLabel')}>
          <Input
            inputMode="numeric"
            value={minutes}
            placeholder="60"
            onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
      )}
      {mode === 'package' && (
        <Field label={t('hall.cashMode.package')}>
          <Select value={packageId} onChange={(e) => setPackageId(e.target.value)}>
            <option value="">—</option>
            {active.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {packageLength(p)} · {formatSum(p.price)}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Button
        disabled={!valid || !hasShift}
        loading={create.isPending}
        onClick={() => create.mutate()}
        variant="violet"
      >
        <KeyRound className="h-4 w-4" />
        {t('codes.create')}
      </Button>

      <div className="text-muted-foreground mt-1 text-xs font-semibold uppercase">
        {t('codes.active')}
      </div>
      {codes.data?.length === 0 && <Empty>{t('common.empty')}</Empty>}
      <ul className="divide-border divide-y text-sm">
        {codes.data?.map((c) => (
          <li key={c.id} className="flex items-center gap-2 py-2">
            <div className="min-w-0 flex-1">
              <div className="font-medium">
                {c.kind === 'WALLET'
                  ? t('codes.wallet')
                  : c.prepaidAmount
                    ? formatSum(c.prepaidAmount)
                    : c.prepaidMinutes
                      ? formatMinutes(c.prepaidMinutes)
                      : (pkgName.get(c.packageId ?? '')?.name ?? t('hall.cashMode.package'))}
              </div>
              <div className="text-muted-foreground text-xs">
                {t('codes.until', { time: hm(c.expiresAt) })}
              </div>
            </div>
            <Button
              size="icon"
              variant="red"
              aria-label={t('codes.cancel')}
              title={t('codes.cancel')}
              onClick={() => cancel.mutate(c.id)}
            >
              <X className="h-4 w-4" />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
  const dialog = created && <CodeDialog code={created} onClose={() => setCreated(null)} />;
  if (embedded) {
    return (
      <>
        {body}
        {dialog}
      </>
    );
  }
  return (
    <Card>
      <CardHeader title={t('codes.title')} icon={KeyRound} tone="violet" />
      {body}
      {dialog}
    </Card>
  );
}

/** Sidebar'dagi tez tugma: istalgan sahifadan kirish kodi berish */
export function AccessCodeDialog({ onClose }: { onClose: () => void }) {
  const shift = useShift();
  return (
    <Dialog open onClose={onClose} title={t('codes.title')}>
      <AccessCodesCard hasShift={!!shift.data} embedded />
    </Dialog>
  );
}
