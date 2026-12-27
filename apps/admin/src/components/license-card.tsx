'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck } from 'lucide-react';
import type { LocalServerStatus } from '@clubpass/shared';
import { api } from '@/lib/api';
import { useClub } from '@/lib/club';
import { LOCAL_STATUS_KEY, useLocalServer } from '@/lib/local-server';
import { formatDate } from '@/app/platform/format';
import { t } from '@/i18n';
import { useToast } from '@/components/toast';
import { Badge, Button, Card, CardHeader, ErrorBox, Field, Input } from '@/components/ui';

/** Internetsiz server litsenziyasi: server kodi va super admin bergan kalitni kiritish */
export function LicenseCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const { club } = useClub();
  const { data } = useLocalServer();
  const [key, setKey] = useState('');
  const install = useMutation({
    mutationFn: () =>
      api<LocalServerStatus>('/local/license', { method: 'POST', body: { key: key.trim() } }),
    onSuccess: async (status) => {
      qc.setQueryData(LOCAL_STATUS_KEY, status);
      setKey('');
      toast(t('license.installed'));
      await qc.invalidateQueries({ queryKey: ['clubs'] });
    },
  });
  if (!data?.offline || !data.license) return null;
  const { state, expiresAt } = data.license;

  return (
    <Card className="text-left">
      <CardHeader title={t('license.title')} icon={BadgeCheck} tone="emerald">
        <p className="text-muted-foreground text-xs">{t('license.hint')}</p>
      </CardHeader>
      <div className="flex flex-col gap-4 px-5 pb-5 text-sm">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div>
            <div className="text-muted-foreground text-xs">{t('license.serverId')}</div>
            <div className="font-mono text-lg font-bold select-all">{data.serverId}</div>
          </div>
          <Badge tone={state === 'VALID' ? 'green' : state === 'NONE' ? 'amber' : 'red'}>
            {t(`license.state.${state}`)}
          </Badge>
          {expiresAt && (
            <span className="text-muted-foreground">
              {t('license.until', { date: formatDate(expiresAt) })}
            </span>
          )}
        </div>
        {club.role === 'OWNER' && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              install.mutate();
            }}
          >
            <Field label={t('license.key')}>
              <Input
                className="font-mono"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder="CPL1.…"
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
            {install.error && <ErrorBox error={install.error} />}
            <Button
              type="submit"
              className="self-start"
              loading={install.isPending}
              disabled={key.trim().length < 20}
            >
              {t('license.install')}
            </Button>
          </form>
        )}
      </div>
    </Card>
  );
}
