'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import {
  PC_SECURITY_PRESETS,
  PcSecurityPresetValues,
  pcSecurityPreset,
  pcSecuritySchema,
  type PcSecurity,
  type PcSecurityPreset,
} from '@clubpass/shared';
import { api, errorText } from '@/lib/api';
import { useClub } from '@/lib/club';
import { cn } from '@/lib/cn';
import { t, type TextKey } from '@/i18n';
import { useToast } from '@/components/toast';
import { Button, Card, CardHeader, Field, Switch } from '@/components/ui';

type Flag = Exclude<keyof PcSecurity, 'allowedApps'>;

const FLAGS: Flag[] = [
  'blockSystemTools',
  'restrictShell',
  'hideDrives',
  'blockUsbStorage',
  'appAllowlist',
  'lockAdminAccounts',
];

const APP_NAME = /^[\w .+\-()]+$/;

/** Mijoz kompyuterlari xavfsizligi (egasi): tayyor daraja, alohida qatlamlar, ruxsat etilgan dasturlar. */
export function PcSecurityCard() {
  const { club, base } = useClub();
  const qc = useQueryClient();
  const toast = useToast();
  const owner = club.role === 'OWNER';
  const [draft, setDraft] = useState<PcSecurity>(club.pcSecurity);
  const [appsText, setAppsText] = useState(club.pcSecurity.allowedApps.join('\n'));
  const [busy, setBusy] = useState(false);

  const appNames = appsText
    .split(/[\n,;]/)
    .map((x) => x.trim())
    .filter(Boolean);
  const badApp = appNames.find((x) => x.length > 64 || !APP_NAME.test(x));
  const preset = pcSecurityPreset(draft);
  const pinMissing = draft.lockAdminAccounts && !club.hasAgentPin;

  const applyPreset = (p: PcSecurityPreset) => setDraft({ ...draft, ...PC_SECURITY_PRESETS[p] });

  const save = async () => {
    const body = pcSecuritySchema.parse({ ...draft, allowedApps: appNames });
    setBusy(true);
    try {
      await api(base, { method: 'PATCH', body: { pcSecurity: body } });
      await qc.invalidateQueries({ queryKey: ['clubs'] });
      setAppsText(body.allowedApps.join('\n'));
      toast(t('common.saved'));
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader title={t('pcsec.title')} icon={ShieldCheck} tone="success">
        <p className="text-muted-foreground text-xs">{t('pcsec.hint')}</p>
      </CardHeader>
      <div className="flex flex-col gap-4 px-5 pb-4">
        <Field label={t('pcsec.preset')}>
          <div className="flex flex-wrap gap-2" role="radiogroup">
            {PcSecurityPresetValues.map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={preset === p}
                disabled={!owner}
                onClick={() => applyPreset(p)}
                className={cn(
                  'rounded-md border px-3 py-1.5 text-sm transition-colors disabled:opacity-60',
                  preset === p
                    ? 'border-primary bg-primary/10 text-primary font-medium'
                    : 'hover:bg-muted',
                )}
              >
                {t(('pcsec.preset.' + p) as TextKey)}
              </button>
            ))}
            {preset === null && (
              <span className="text-muted-foreground self-center text-xs">
                {t('pcsec.preset.custom')}
              </span>
            )}
          </div>
        </Field>

        <ul className="divide-border flex flex-col divide-y rounded-md border">
          {FLAGS.map((flag) => (
            <li key={flag} className="flex items-start justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0">
                <div className="text-sm font-medium">{t(('pcsec.' + flag) as TextKey)}</div>
                <p className="text-muted-foreground text-xs">
                  {t(('pcsec.' + flag + 'Hint') as TextKey)}
                </p>
                {flag === 'lockAdminAccounts' && pinMissing && (
                  <p className="text-danger mt-1 text-xs">{t('pcsec.needPin')}</p>
                )}
              </div>
              <Switch
                checked={draft[flag]}
                disabled={!owner}
                label={t(('pcsec.' + flag) as TextKey)}
                onChange={(v) => setDraft({ ...draft, [flag]: v })}
              />
            </li>
          ))}
        </ul>

        {draft.appAllowlist && (
          <Field label={t('pcsec.allowedApps')} hint={t('pcsec.allowedAppsHint')}>
            <textarea
              className="border-input bg-background min-h-24 w-full rounded-md border px-3 py-2 font-mono text-sm disabled:opacity-60"
              disabled={!owner}
              spellCheck={false}
              value={appsText}
              onChange={(e) => setAppsText(e.target.value)}
            />
            {badApp && (
              <p className="text-danger mt-1 text-xs">
                {t('pcsec.allowedAppsInvalid', { name: badApp })}
              </p>
            )}
          </Field>
        )}

        <p className="bg-muted/50 rounded-md px-3 py-2 text-xs">{t('pcsec.adminTip')}</p>

        {owner ? (
          <Button
            className="self-end"
            disabled={Boolean(badApp) || pinMissing || appNames.length > 100}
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
