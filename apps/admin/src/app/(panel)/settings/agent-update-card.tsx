'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import {
  compareVersions,
  type AgentUpdateOverview,
  type AgentUpdatePcView,
  type AgentUpdateResult,
} from '@clubpass/shared';
import { api, errorText } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { t, type TextKey } from '@/i18n';
import { useToast } from '@/components/toast';
import { Badge, Button, Card, CardHeader } from '@/components/ui';

/** Avto-yangilashni biladigan birinchi versiya — undan eskisi bir marta qo'lda yangilanadi */
const AUTO_UPDATE_SINCE = '0.1.5';

/** Kompyuterlardagi agent versiyasi va masofadan yangilash (boshlash — faqat egasi). */
export function AgentUpdateCard() {
  const { club, base } = useClub();
  const qc = useQueryClient();
  const toast = useToast();
  const owner = club.role === 'OWNER';
  const [busy, setBusy] = useState<string | null>(null);
  const key = clubKey(club.id, 'agent-update');
  const q = useQuery({
    queryKey: key,
    queryFn: () => api<AgentUpdateOverview>(base + '/agent-update'),
    refetchInterval: 15_000,
  });

  const start = async (pcIds?: string[]) => {
    setBusy(pcIds?.[0] ?? 'all');
    try {
      const r = await api<AgentUpdateResult>(base + '/agent-update', {
        method: 'POST',
        body: pcIds ? { pcIds } : {},
      });
      toast(t('agentUpd.started', { sent: r.sent, queued: r.queued }));
      await qc.invalidateQueries({ queryKey: key });
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(null);
    }
  };

  const data = q.data;
  const latest = data?.latest ?? null;
  const outdated = data?.pcs.filter((p) => p.outdated) ?? [];
  const legacy = outdated.some((p) => compareVersions(p.agentVersion, AUTO_UPDATE_SINCE) < 0);

  return (
    <Card>
      <CardHeader title={t('agentUpd.title')} icon={RefreshCw} tone="primary">
        <p className="text-muted-foreground text-xs">{t('agentUpd.hint')}</p>
      </CardHeader>
      <div className="flex flex-col gap-3 px-5 pb-4">
        {q.isError && <p className="text-danger text-sm">{errorText(q.error)}</p>}
        {data && !latest && (
          <p className="text-muted-foreground text-sm">{t('agentUpd.noLatest')}</p>
        )}
        {latest && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm">
              <div className="font-medium">{t('agentUpd.latest', { v: latest.version })}</div>
              <div className="text-muted-foreground text-xs">
                {outdated.length
                  ? t('agentUpd.outdatedCount', { n: outdated.length })
                  : t('agentUpd.allFresh')}
              </div>
            </div>
            {owner && outdated.length > 0 && (
              <Button
                loading={busy === 'all'}
                disabled={busy !== null}
                onClick={() => void start()}
              >
                {t('agentUpd.updateAll')}
              </Button>
            )}
          </div>
        )}
        {data?.rolloutVersion && latest && outdated.length > 0 && (
          <p className="bg-muted/50 rounded-md px-3 py-2 text-xs">
            {t('agentUpd.rollout', { v: data.rolloutVersion })}
          </p>
        )}
        {legacy && <p className="text-warning-foreground text-xs">{t('agentUpd.oldNoAuto')}</p>}

        {data && data.pcs.length > 0 && (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-muted-foreground text-left text-xs">
                <tr>
                  <th className="px-3 py-2 font-medium">{t('agentUpd.pc')}</th>
                  <th className="px-3 py-2 font-medium">{t('agentUpd.version')}</th>
                  <th className="px-3 py-2 font-medium">{t('agentUpd.status')}</th>
                  <th />
                </tr>
              </thead>
              <tbody className="divide-border divide-y">
                {data.pcs.map((p) => (
                  <PcRow
                    key={p.pcId}
                    pc={p}
                    canUpdate={owner && Boolean(latest)}
                    busy={busy === p.pcId}
                    disabled={busy !== null}
                    onUpdate={() => void start([p.pcId])}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Card>
  );
}

function PcRow({
  pc,
  canUpdate,
  busy,
  disabled,
  onUpdate,
}: {
  pc: AgentUpdatePcView;
  canUpdate: boolean;
  busy: boolean;
  disabled: boolean;
  onUpdate: () => void;
}) {
  // O'rnatilgach agent yangi versiya bilan qayta ulanadi — eski holat endi ko'rsatilmaydi
  const update =
    pc.update && compareVersions(pc.agentVersion, pc.update.version) < 0 ? pc.update : null;
  return (
    <tr>
      <td className="px-3 py-2">
        <div className="font-medium">#{pc.number}</div>
        {pc.hostname && <div className="text-muted-foreground text-xs">{pc.hostname}</div>}
      </td>
      <td className="px-3 py-2 font-mono text-xs">{pc.agentVersion ?? t('agentUpd.unknown')}</td>
      <td className="px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {pc.outdated ? (
            <Badge tone="amber">{t('agentUpd.old')}</Badge>
          ) : (
            <Badge tone="green">{t('agentUpd.fresh')}</Badge>
          )}
          {!pc.online && <Badge>{t('agentUpd.offline')}</Badge>}
          {update && (
            <Badge
              tone={update.state === 'FAILED' ? 'red' : 'blue'}
              title={update.error ?? undefined}
            >
              {t(('agentUpd.state.' + update.state) as TextKey)}
            </Badge>
          )}
        </div>
        {update?.state === 'FAILED' && update.error && (
          <p className="text-danger mt-1 max-w-xs truncate text-xs" title={update.error}>
            {update.error}
          </p>
        )}
      </td>
      <td className="px-3 py-2 text-right">
        {canUpdate && pc.outdated && pc.online && (
          <Button size="sm" variant="outline" loading={busy} disabled={disabled} onClick={onUpdate}>
            {t('agentUpd.update')}
          </Button>
        )}
      </td>
    </tr>
  );
}
