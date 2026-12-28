'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import type { GlavniyStatus } from '@clubpass/shared';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/money';
import type { PlatformClub } from '@/lib/types';
import { t } from '@/i18n';
import { OnlineBadge } from '@/components/glavniy';
import { Badge, Button, ErrorBox, Spinner } from '@/components/ui';

/** Glavniy klub: aloqa holati va bog'lash kodi (klub egasi o'rniga super admin ham bera oladi) */
export function HostingGlavniy({ club }: { club: PlatformClub }) {
  const path = `/platform/clubs/${club.id}/glavniy`;
  const status = useQuery({
    queryKey: ['platform', 'glavniy', club.id],
    queryFn: () => api<GlavniyStatus>(path),
    refetchInterval: 15_000,
  });
  const code = useMutation({
    mutationFn: () => api<{ code: string }>(path + '/link-code', { method: 'POST' }),
  });
  const linked = status.data?.linked === true;
  return (
    <div className="border-border mt-5 space-y-3 border-t pt-4 text-sm">
      <p className="font-semibold">{t('glavniy.title')}</p>
      {status.isLoading && <Spinner />}
      {status.error && <ErrorBox error={status.error} onRetry={() => void status.refetch()} />}
      {status.data && !linked && (
        <p className="text-muted-foreground">{t('platform.glavniy.none')}</p>
      )}
      {linked && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Badge tone="green">{t('glavniy.linked')}</Badge>
          <span className="font-semibold">{status.data?.computerName}</span>
          <OnlineBadge online={status.data?.online === true} />
          <span className="text-muted-foreground">
            {status.data?.lastSyncAt
              ? t('glavniy.lastSync', { date: formatDateTime(status.data.lastSyncAt) })
              : t('glavniy.neverSynced')}
          </span>
        </div>
      )}
      {code.data && (
        <div className="bg-muted rounded-lg p-3">
          <div className="font-mono text-xl font-bold tracking-widest select-all">
            {code.data.code}
          </div>
          <p className="text-muted-foreground mt-1 text-xs">{t('glavniy.codeHint')}</p>
        </div>
      )}
      {code.error && <ErrorBox error={code.error} />}
      {status.data && (
        <Button
          type="button"
          variant="outline"
          loading={code.isPending}
          onClick={() => code.mutate()}
        >
          {t(linked ? 'glavniy.replace' : 'glavniy.getCode')}
        </Button>
      )}
    </div>
  );
}
