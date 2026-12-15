'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { api, errorText } from '@/lib/api';
import { t } from '@/i18n';
import { useToast } from '@/components/toast';
import { Button, Dialog } from '@/components/ui';

interface Result {
  version: string;
  clubs: number;
  sent: number;
  queued: number;
}

/**
 * Bir tugma: eskirgan agentlarga yangilash buyrug'i (onlayn — darhol, oflayn — ulanganda).
 * `clubId` bo'lmasa — barcha faol/sinovdagi klublar.
 */
export function AgentUpdateButton({
  clubId,
  outdated,
  latest,
  size = 'md',
}: {
  clubId?: string;
  outdated: number;
  latest: string | null;
  size?: 'sm' | 'md';
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const run = useMutation({
    mutationFn: () =>
      api<Result>('/platform/agent-update', {
        method: 'POST',
        body: clubId ? { clubIds: [clubId] } : {},
      }),
    onSuccess: async (r) => {
      setOpen(false);
      toast(
        t('platform.agentUpd.done', {
          v: r.version,
          clubs: r.clubs,
          sent: r.sent,
          queued: r.queued,
        }),
      );
      await qc.invalidateQueries({ queryKey: ['platform'] });
    },
    onError: (err) => toast(errorText(err), 'error'),
  });
  const disabled = !latest || outdated === 0;
  return (
    <>
      <Button
        size={size}
        disabled={disabled}
        title={
          !latest ? t('agentUpd.noLatest') : outdated === 0 ? t('agentUpd.allFresh') : undefined
        }
        onClick={() => setOpen(true)}
      >
        <RefreshCw className="h-4 w-4" />
        {clubId ? t('agentUpd.update') : t('platform.agentUpd.all')}
        {outdated > 0 && <span className="rounded bg-white/20 px-1.5 text-xs">{outdated}</span>}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={clubId ? t('agentUpd.update') : t('platform.agentUpd.all')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button loading={run.isPending} onClick={() => run.mutate()}>
              {t('agentUpd.update')}
            </Button>
          </>
        }
      >
        <p className="text-sm">
          {t(clubId ? 'platform.agentUpd.confirmClub' : 'platform.agentUpd.confirmAll', {
            n: outdated,
            v: latest ?? '—',
          })}
        </p>
      </Dialog>
    </>
  );
}
