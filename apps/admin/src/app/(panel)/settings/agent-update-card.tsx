'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, RefreshCw } from 'lucide-react';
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
/** Bosilgandan keyin agent birinchi holatni yuborguncha kutish (sekundlar ichida keladi) */
const REQUEST_PENDING_MS = 2 * 60_000;
/** Shundan uzoq "jarayonda" qolgan holat osilib qolgan deb hisoblanadi — loader to'xtaydi */
const STATE_STALE_MS = 15 * 60_000;

/** O'rnatilgach agent yangi versiya bilan qayta ulanadi — eski holat endi ko'rsatilmaydi */
function currentUpdate(pc: AgentUpdatePcView) {
  return pc.update && compareVersions(pc.agentVersion, pc.update.version) < 0 ? pc.update : null;
}

/**
 * Yangilash jarayondami: agent holati (kutmoqda/yuklanmoqda/o'rnatilmoqda) yoki endigina
 * bosilgan va holat hali kelmagan. Tugaguncha tugma loader bilan turadi — qayta bosilmaydi.
 */
function updatePending(
  pc: AgentUpdatePcView,
  latest: string | undefined,
  requestedAt: number | undefined,
  now: number,
) {
  if (!pc.outdated) return false;
  const u = currentUpdate(pc);
  // Oldingi versiyaga urinish (masalan osilib qolgan) yangisini qayta bosishga to'sqinlik qilmasin
  if (u && u.version === latest) {
    return u.state !== 'FAILED' && now - Date.parse(u.at) < STATE_STALE_MS;
  }
  return requestedAt !== undefined && now - requestedAt < REQUEST_PENDING_MS;
}

/** Kompyuterlardagi agent versiyasi va masofadan yangilash (boshlash — faqat egasi). */
export function AgentUpdateCard() {
  const { club, base } = useClub();
  const qc = useQueryClient();
  const toast = useToast();
  const owner = club.role === 'OWNER';
  const [busy, setBusy] = useState<string | null>(null);
  /** pcId → bosilgan vaqt (agent holati kelguncha loader ko'rsatish uchun) */
  const [requested, setRequested] = useState<Record<string, number>>({});
  const key = clubKey(club.id, 'agent-update');
  const q = useQuery({
    queryKey: key,
    queryFn: () => api<AgentUpdateOverview>(base + '/agent-update'),
    // Jarayon ketayotganda holat tezroq yangilanadi
    refetchInterval: (query) => {
      const d = query.state.data;
      const now = Date.now();
      const v = d?.latest?.version;
      return d?.pcs.some((p) => updatePending(p, v, requested[p.pcId], now)) ? 3_000 : 15_000;
    },
  });

  const start = async (pcIds?: string[]) => {
    setBusy(pcIds?.[0] ?? 'all');
    const targets = pcIds ?? q.data?.pcs.filter((p) => p.outdated && p.online).map((p) => p.pcId);
    try {
      const r = await api<AgentUpdateResult>(base + '/agent-update', {
        method: 'POST',
        body: pcIds ? { pcIds } : {},
      });
      const at = Date.now();
      setRequested((prev) => ({
        ...prev,
        ...Object.fromEntries((targets ?? []).map((id) => [id, at])),
      }));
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
  // Oxirgi so'rov vaqti — jarayonda har 3 s yangilanadi (render'da Date.now() chaqirilmaydi)
  const now = q.dataUpdatedAt;
  const pending = new Set(
    outdated
      .filter((p) => updatePending(p, latest?.version, requested[p.pcId], now))
      .map((p) => p.pcId),
  );
  // Onlayn eskirganlarning hammasi jarayonda — «Hammasini yangilash» ham loader bilan
  const onlineOutdated = outdated.filter((p) => p.online);
  const allPending = pending.size > 0 && onlineOutdated.every((p) => pending.has(p.pcId));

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
                loading={busy === 'all' || allPending}
                disabled={busy !== null || allPending}
                onClick={() => void start()}
              >
                {allPending ? t('agentUpd.updating') : t('agentUpd.updateAll')}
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
                    pending={pending.has(p.pcId)}
                    latestVersion={latest?.version}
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
  pending,
  latestVersion,
  disabled,
  onUpdate,
}: {
  pc: AgentUpdatePcView;
  canUpdate: boolean;
  busy: boolean;
  pending: boolean;
  latestVersion: string | undefined;
  disabled: boolean;
  onUpdate: () => void;
}) {
  const update = currentUpdate(pc);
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
        {pending ? (
          // O'rnatishda agent qayta ishga tushadi (oflayn ko'rinadi) — loader baribir turadi
          <span className="text-primary inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap">
            <Loader2 className="h-4 w-4 animate-spin" />
            {update && update.version === latestVersion
              ? t(('agentUpd.state.' + update.state) as TextKey)
              : t('agentUpd.updating')}
          </span>
        ) : (
          canUpdate &&
          pc.outdated &&
          pc.online && (
            <Button
              size="sm"
              variant="outline"
              loading={busy}
              disabled={disabled}
              onClick={onUpdate}
            >
              {t('agentUpd.update')}
            </Button>
          )
        )}
      </td>
    </tr>
  );
}
