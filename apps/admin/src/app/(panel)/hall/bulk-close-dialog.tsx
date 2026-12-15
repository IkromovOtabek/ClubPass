'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import { api, errorText } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { formatElapsed, formatSum } from '@/lib/money';
import type { AdminSession, Pc } from '@/lib/types';
import { clubHm } from '@/lib/time';
import { cn } from '@/lib/cn';
import { Badge, Button, Dialog, Spinner } from '@/components/ui';
import { t } from '@/i18n';
import { SessionOrderList, unpaidCashTotal, useOrdersBySession } from './session-orders';

type Result = { ok: true; collect: bigint } | { ok: false; error: string };

/** O'ynalgan vaqt, soniya (pauza hisobga olinmaydi) */
function elapsedSec(s: AdminSession, now: number): number {
  return (
    ((s.pausedAt ? Date.parse(s.pausedAt) : now) - Date.parse(s.startedAt) - s.pausedMs) / 1000
  );
}

/**
 * Tanlangan PC'larni ommaviy yopish. Avval har PC bo'yicha sessiya va buyurtmalar ro'yxati
 * (to'lanmagan naqd buyurtma — ogohlantirish), keyin mavjud endpointlar ketma-ket:
 * faol sessiya — `session/end`, texnik rejim — `command lock` (har biri alohida audit).
 */
export function BulkCloseDialog({
  pcs,
  sessions,
  now,
  onClose,
  onDone,
}: {
  pcs: Pc[];
  sessions: Map<string, AdminSession>;
  now: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const { club, base } = useClub();
  const qc = useQueryClient();
  // Ochilgan paytdagi holat: yopilgach tanlov tozalanadi va sessiyalar yo'qoladi, natija esa ko'rinib turishi kerak
  const [snapshot] = useState(() => ({
    pcs: [...pcs].sort((a, b) => a.number - b.number),
    sessions: new Map(
      pcs.flatMap((p) => (sessions.has(p.id) ? [[p.id, sessions.get(p.id)!]] : [])),
    ),
  }));
  const sorted = snapshot.pcs;
  const sessionIds = sorted.flatMap((p) => {
    const s = snapshot.sessions.get(p.id);
    return s ? [s.id] : [];
  });
  const orders = useOrdersBySession(sessionIds);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Map<string, Result> | null>(null);

  const unpaid = sessionIds.reduce(
    (sum, id) => sum + unpaidCashTotal(orders.bySession.get(id) ?? []),
    0n,
  );
  const closable = sorted.filter((p) => snapshot.sessions.has(p.id) || p.status === 'MAINTENANCE');

  const run = async () => {
    setBusy(true);
    const out = new Map<string, Result>();
    for (const pc of closable) {
      try {
        if (snapshot.sessions.has(pc.id)) {
          const s = await api<AdminSession>(base + '/pcs/' + pc.id + '/session/end', {
            method: 'POST',
          });
          // Naqd sessiya: sessiya summasi + to'lanmagan naqd buyurtmalar
          const due =
            (s.payMode === 'CASH' ? BigInt(s.totalCharged) : 0n) +
            unpaidCashTotal(orders.bySession.get(s.id) ?? []);
          out.set(pc.id, { ok: true, collect: due });
        } else {
          await api(base + '/pcs/' + pc.id + '/command', {
            method: 'POST',
            body: { action: 'lock' },
          });
          out.set(pc.id, { ok: true, collect: 0n });
        }
      } catch (err) {
        out.set(pc.id, { ok: false, error: errorText(err) });
      }
      setResults(new Map(out));
    }
    for (const k of ['pcs', 'activeSessions', 'sessions', 'shift', 'orders']) {
      void qc.invalidateQueries({ queryKey: clubKey(club.id, k) });
    }
    setBusy(false);
    onDone();
  };

  const finished = results !== null && !busy;
  const totalCollect = [...(results?.values() ?? [])].reduce(
    (s, r) => s + (r.ok ? r.collect : 0n),
    0n,
  );

  return (
    <Dialog
      open
      onClose={busy ? () => undefined : onClose}
      title={t('bulk.closeTitle', { n: sorted.length })}
      className="max-w-2xl"
      footer={
        finished ? (
          <>
            {totalCollect > 0n && (
              <span className="mr-auto self-center text-sm font-semibold">
                {t('bulk.collectTotal', { sum: formatSum(totalCollect) })}
              </span>
            )}
            <Button onClick={onClose}>{t('common.close')}</Button>
          </>
        ) : (
          <>
            <Button variant="outline" disabled={busy} onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              disabled={closable.length === 0 || orders.pending}
              loading={busy}
              onClick={() => void run()}
            >
              {t('bulk.closeConfirm', { n: closable.length })}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-muted-foreground text-sm">{t('bulk.closeHint')}</p>
        {unpaid > 0n && !finished && (
          <div className="border-danger/30 bg-danger/8 text-danger flex items-start gap-2 rounded-lg border px-3 py-2 text-sm font-medium">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            {t('bulk.unpaidWarn', { sum: formatSum(unpaid) })}
          </div>
        )}
        {orders.pending && <Spinner className="py-4" />}
        <div className="flex max-h-[55vh] flex-col gap-2.5 overflow-y-auto pr-1">
          {sorted.map((pc) => {
            const s = snapshot.sessions.get(pc.id);
            const list = s ? (orders.bySession.get(s.id) ?? []) : [];
            const pcUnpaid = unpaidCashTotal(list);
            const r = results?.get(pc.id);
            return (
              <section
                key={pc.id}
                className={cn(
                  'rounded-xl border p-3',
                  pcUnpaid > 0n && !r ? 'border-danger/40' : 'border-border',
                )}
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-bold">{t('pc.title', { n: pc.number })}</span>
                  {s ? (
                    <>
                      <span className="tabular text-muted-foreground text-sm">
                        {t('bulk.started', {
                          time: clubHm(s.startedAt, club.timezone),
                          elapsed: formatElapsed(elapsedSec(s, now)),
                        })}
                      </span>
                      <Badge tone={s.payMode === 'CASH' ? 'amber' : 'blue'}>
                        {s.isFree
                          ? t('hall.free')
                          : s.payMode === 'CASH'
                            ? t('hall.cash')
                            : (s.user?.firstName ?? s.user?.phone ?? t('hall.wallet'))}
                      </Badge>
                      <span className="tabular ml-auto text-sm font-semibold">
                        {t('bulk.sessionSum', { sum: formatSum(s.totalCharged) })}
                      </span>
                    </>
                  ) : (
                    <span className="text-muted-foreground text-sm">
                      {pc.status === 'MAINTENANCE' ? t('bulk.maintLock') : t('bulk.noSession')}
                    </span>
                  )}
                </div>
                {s && (
                  <div className="mt-2">
                    <SessionOrderList orders={list} />
                  </div>
                )}
                {r && (
                  <div
                    className={cn(
                      'mt-2 flex items-center gap-1.5 text-sm font-medium',
                      r.ok ? 'text-success' : 'text-danger',
                    )}
                  >
                    {r.ok ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
                    {r.ok
                      ? r.collect > 0n
                        ? t('bulk.closedCollect', { sum: formatSum(r.collect) })
                        : t('bulk.closed')
                      : r.error}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </Dialog>
  );
}
