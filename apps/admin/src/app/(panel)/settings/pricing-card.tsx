'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BadgePercent, Plus, Trash2 } from 'lucide-react';
import { CASH_ROUNDING_STEPS } from '@clubpass/shared';
import { api, errorText } from '@/lib/api';
import { useClub } from '@/lib/club';
import { formatSum } from '@/lib/money';
import { t } from '@/i18n';
import { useToast } from '@/components/toast';
import { Button, Card, CardHeader, Field, Input, Select } from '@/components/ui';

interface TierDraft {
  hours: string;
  pct: string;
}

/** Narx qoidalari (egasi): naqd summani yaxlitlash va doimiy mijoz chegirmasi. */
export function PricingCard() {
  const { club, base } = useClub();
  const qc = useQueryClient();
  const toast = useToast();
  const owner = club.role === 'OWNER';
  const [rounding, setRounding] = useState(club.cashRounding);
  const [tiers, setTiers] = useState<TierDraft[]>(
    (club.discountTiers ?? []).map((x) => ({ hours: String(x.hours), pct: String(x.pct) })),
  );
  const [busy, setBusy] = useState(false);

  const parsed = tiers.map((x) => ({ hours: Number(x.hours), pct: Number(x.pct) }));
  const tiersOk =
    parsed.every(
      (x) =>
        Number.isInteger(x.hours) &&
        x.hours >= 1 &&
        Number.isInteger(x.pct) &&
        x.pct >= 1 &&
        x.pct <= 50,
    ) && new Set(parsed.map((x) => x.hours)).size === parsed.length;

  const save = async () => {
    setBusy(true);
    try {
      await api(base, {
        method: 'PATCH',
        body: { cashRounding: rounding, discountTiers: parsed },
      });
      await qc.invalidateQueries({ queryKey: ['clubs'] });
      toast(t('common.saved'));
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader title={t('pricing.title')} icon={BadgePercent} tone="violet">
        <p className="text-muted-foreground text-xs">{t('pricing.hint')}</p>
      </CardHeader>
      <div className="flex flex-col gap-4 px-5 pb-4">
        <Field label={t('pricing.rounding')} hint={t('pricing.roundingHint')}>
          <Select value={rounding} disabled={!owner} onChange={(e) => setRounding(e.target.value)}>
            {CASH_ROUNDING_STEPS.map((step) => (
              <option key={String(step)} value={String(step)}>
                {step === 0n ? t('pricing.noRounding') : formatSum(String(step))}
              </option>
            ))}
          </Select>
        </Field>

        <div className="flex flex-col gap-2">
          <div className="text-sm font-medium">{t('pricing.tiers')}</div>
          <p className="text-muted-foreground -mt-1 text-xs">{t('pricing.tiersHint')}</p>
          {tiers.map((tier, i) => (
            <div key={i} className="flex items-end gap-2">
              <Field className="flex-1" label={t('pricing.fromHours')}>
                <Input
                  inputMode="numeric"
                  disabled={!owner}
                  value={tier.hours}
                  onChange={(e) =>
                    setTiers(
                      tiers.map((x, j) =>
                        j === i ? { ...x, hours: e.target.value.replace(/\D/g, '') } : x,
                      ),
                    )
                  }
                />
              </Field>
              <Field className="w-24" label={t('pricing.pct')}>
                <Input
                  inputMode="numeric"
                  disabled={!owner}
                  value={tier.pct}
                  onChange={(e) =>
                    setTiers(
                      tiers.map((x, j) =>
                        j === i ? { ...x, pct: e.target.value.replace(/\D/g, '') } : x,
                      ),
                    )
                  }
                />
              </Field>
              {owner && (
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t('common.delete')}
                  onClick={() => setTiers(tiers.filter((_, j) => j !== i))}
                >
                  <Trash2 className="text-danger h-4 w-4" />
                </Button>
              )}
            </div>
          ))}
          {owner && tiers.length < 10 && (
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              onClick={() => setTiers([...tiers, { hours: '', pct: '' }])}
            >
              <Plus className="h-4 w-4" />
              {t('pricing.addTier')}
            </Button>
          )}
          {!tiersOk && <p className="text-danger text-xs">{t('pricing.tiersInvalid')}</p>}
        </div>

        {owner ? (
          <Button
            className="self-end"
            disabled={!tiersOk}
            loading={busy}
            onClick={() => void save()}
          >
            {t('common.save')}
          </Button>
        ) : (
          <p className="text-muted-foreground text-xs">{t('pricing.ownerOnly')}</p>
        )}
      </div>
    </Card>
  );
}
