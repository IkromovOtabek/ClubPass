'use client';

import { useState, type DragEvent, type ReactNode } from 'react';
import { Move } from 'lucide-react';
import { HALL_MAP_COLS, HALL_MAP_ROWS, pcIssues } from '@clubpass/shared';
import { formatElapsed } from '@/lib/money';
import { useClubMutation } from '@/lib/queries';
import type { AdminSession, Pc } from '@/lib/types';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import { Button, Card, Dialog } from '@/components/ui';

const CELL = 46;
/** Shuncha daqiqa yoki kamroq qolsa — sariq (naqd vaqtli sessiya) */
const SOON_MIN = 5;

const tileTone: Record<Pc['status'], string> = {
  OFFLINE: 'bg-muted text-muted-foreground border-border',
  IDLE: 'bg-success/15 text-success border-success/40',
  IN_USE: 'bg-primary/15 text-primary border-primary/40',
  MAINTENANCE: 'bg-warning/20 text-warning-foreground border-warning/50',
};

/** Naqd vaqtli sessiyada qolgan daqiqa (pauza hisobga olinmaydi); boshqa holatda null */
function minutesLeft(s: AdminSession | undefined, now: number): number | null {
  if (!s || s.payMode !== 'CASH' || s.prepaidMinutes === null) return null;
  const at = s.pausedAt ? Date.parse(s.pausedAt) : now;
  const used = (at - Date.parse(s.startedAt) - s.pausedMs) / 60_000;
  return Math.max(0, Math.floor(s.prepaidMinutes - used));
}

/**
 * Zal xaritasi: PC'lar haqiqiy joylashuvida, holat rangi bilan (kulrang — oflayn, yashil — bo'sh,
 * ko'k — band, sariq — oz vaqt qoldi, qizil chegara — nosozlik). Bosilsa — PC kartasi.
 * Tahrirlash rejimida (egasi/admin) PC'lar katakka sudrab qo'yiladi.
 */
export function HallMap({
  pcs,
  sessions,
  now,
  canEdit,
  renderCard,
}: {
  pcs: Pc[];
  sessions: Map<string, AdminSession>;
  now: number;
  canEdit: boolean;
  renderCard: (pc: Pc) => ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const place = useClubMutation<{ pc: Pc; x: number | null; y: number | null }>(
    ({ pc, x, y }) => ({ path: '/pcs/' + pc.id, method: 'PATCH', body: { mapX: x, mapY: y } }),
    { invalidate: ['pcs'] },
  );

  const byCell = new Map<string, Pc>();
  for (const pc of pcs)
    if (pc.mapX !== null && pc.mapY !== null) byCell.set(pc.mapX + ':' + pc.mapY, pc);
  const unplaced = pcs.filter((p) => p.mapX === null || p.mapY === null);
  const openPc = pcs.find((p) => p.id === open);

  const drop = (x: number | null, y: number | null) => (e: DragEvent) => {
    e.preventDefault();
    const pc = pcs.find((p) => p.id === dragId);
    setDragId(null);
    if (!pc || (pc.mapX === x && pc.mapY === y)) return;
    if (x !== null && byCell.has(x + ':' + y)) return;
    place.mutate({ pc, x, y });
  };

  const tile = (pc: Pc) => {
    const s = sessions.get(pc.id);
    const left = minutesLeft(s, now);
    const issue = pc.status !== 'OFFLINE' && pcIssues(pc.health).length > 0;
    const soon = left !== null && left <= SOON_MIN;
    const elapsed = s
      ? ((s.pausedAt ? Date.parse(s.pausedAt) : now) - Date.parse(s.startedAt) - s.pausedMs) / 1000
      : 0;
    return (
      <button
        type="button"
        draggable={editing}
        onDragStart={() => setDragId(pc.id)}
        onDragEnd={() => setDragId(null)}
        onClick={() => !editing && setOpen(pc.id)}
        title={t('pc.title', { n: pc.number }) + ' · ' + t(`pc.status.${pc.status}`)}
        className={cn(
          'flex h-full w-full flex-col items-center justify-center rounded-lg border text-xs leading-tight font-bold transition-shadow hover:shadow-md',
          tileTone[pc.status],
          soon && 'border-warning bg-warning/25 text-warning-foreground',
          issue && 'ring-danger ring-2',
          editing && 'cursor-grab',
        )}
      >
        <span className="text-sm">{pc.number}</span>
        {s && (
          <span className="tabular text-[10px] font-semibold opacity-80">
            {s.pausedAt ? '⏸' : left !== null ? left + "'" : formatElapsed(elapsed).slice(0, -3)}
          </span>
        )}
      </button>
    );
  };

  return (
    <Card className="p-4">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="text-muted-foreground flex flex-wrap gap-3 text-xs">
          {(['IDLE', 'IN_USE', 'MAINTENANCE', 'OFFLINE'] as const).map((st) => (
            <span key={st} className="flex items-center gap-1.5">
              <span className={cn('h-3 w-3 rounded border', tileTone[st])} />
              {t(`pc.status.${st}`)}
            </span>
          ))}
          <span className="flex items-center gap-1.5">
            <span className="border-warning bg-warning/25 h-3 w-3 rounded border" />
            {t('map.soon', { m: SOON_MIN })}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="ring-danger h-3 w-3 rounded ring-2" />
            {t('map.issue')}
          </span>
        </div>
        {canEdit && (
          <Button
            size="sm"
            variant={editing ? 'default' : 'outline'}
            className="ml-auto"
            onClick={() => setEditing((v) => !v)}
          >
            <Move className="h-4 w-4" />
            {editing ? t('map.done') : t('map.edit')}
          </Button>
        )}
      </div>

      {editing && (
        <div
          className="border-border mb-3 flex min-h-16 flex-wrap items-center gap-2 rounded-lg border border-dashed p-2"
          onDragOver={(e) => e.preventDefault()}
          onDrop={drop(null, null)}
        >
          <span className="text-muted-foreground text-xs">{t('map.tray')}</span>
          {unplaced.map((pc) => (
            <div key={pc.id} style={{ width: CELL - 6, height: CELL - 6 }}>
              {tile(pc)}
            </div>
          ))}
        </div>
      )}
      {!editing && unplaced.length > 0 && (
        <p className="text-muted-foreground mb-3 text-xs">
          {t('map.unplaced', { n: unplaced.length })}
        </p>
      )}

      <div className="overflow-x-auto">
        <div
          className="relative grid"
          style={{
            gridTemplateColumns: `repeat(${HALL_MAP_COLS}, ${CELL}px)`,
            gridTemplateRows: `repeat(${HALL_MAP_ROWS}, ${CELL}px)`,
          }}
        >
          {Array.from({ length: HALL_MAP_ROWS }, (_, y) =>
            Array.from({ length: HALL_MAP_COLS }, (_, x) => {
              const pc = byCell.get(x + ':' + y);
              return (
                <div
                  key={x + ':' + y}
                  className={cn('p-[3px]', editing && 'border-border/60 border border-dashed')}
                  onDragOver={(e) => editing && !pc && e.preventDefault()}
                  onDrop={drop(x, y)}
                >
                  {pc && tile(pc)}
                </div>
              );
            }),
          )}
        </div>
      </div>

      <Dialog
        open={!!openPc}
        onClose={() => setOpen(null)}
        title={openPc ? t('pc.title', { n: openPc.number }) : ''}
      >
        {openPc && renderCard(openPc)}
      </Dialog>
    </Card>
  );
}
