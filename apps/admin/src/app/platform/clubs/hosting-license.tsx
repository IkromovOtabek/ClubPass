'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { PlatformClub } from '@/lib/types';
import { t } from '@/i18n';
import { useToast } from '@/components/toast';
import { Button, ErrorBox, Field, Input } from '@/components/ui';
import { formatDate } from '../format';

/** Bir yildan keyingi sana (YYYY-MM-DD) */
function nextYear(): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

/** Oflayn klub uchun litsenziya kaliti: klub panelidagi server kodi + muddat */
export function HostingLicense({ club }: { club: PlatformClub }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [serverId, setServerId] = useState(club.localServerId ?? '');
  const [until, setUntil] = useState(nextYear);
  const issue = useMutation({
    mutationFn: () =>
      api<{ key: string }>(`/platform/clubs/${club.id}/license`, {
        method: 'POST',
        body: { serverId: serverId.trim().toUpperCase(), until },
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['platform'] }),
  });

  return (
    <form
      className="border-border mt-5 space-y-3 border-t pt-4"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        issue.mutate();
      }}
    >
      <p className="text-sm font-semibold">
        {t('platform.license')}
        {club.licenseExpiresAt &&
          ' · ' + t('license.until', { date: formatDate(club.licenseExpiresAt) })}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('license.serverId')} hint={t('platform.serverIdHint')}>
          <Input
            className="font-mono uppercase"
            value={serverId}
            onChange={(e) => setServerId(e.target.value)}
            placeholder="K7QM-2RXD-9HTA"
            required
          />
        </Field>
        <Field label={t('platform.licenseUntil')}>
          <Input type="date" value={until} onChange={(e) => setUntil(e.target.value)} required />
        </Field>
      </div>
      <Button type="submit" variant="outline" loading={issue.isPending}>
        {t('platform.issueLicense')}
      </Button>
      {issue.error && <ErrorBox error={issue.error} />}
      {issue.data && (
        <div className="space-y-2">
          <div className="bg-muted rounded-lg p-3 font-mono text-xs break-all select-all">
            {issue.data.key}
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() =>
              void navigator.clipboard
                ?.writeText(issue.data.key)
                .then(() => toast(t('connect.m1.copied')))
            }
          >
            {t('platform.copyLicense')}
          </Button>
        </div>
      )}
    </form>
  );
}
