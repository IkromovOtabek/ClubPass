'use client';

import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  Eye,
  EyeOff,
  GripVertical,
  LayoutDashboard,
  MoveHorizontal,
  RotateCcw,
} from 'lucide-react';
import type { PageLayout } from '@clubpass/shared';
import { cn } from '@/lib/cn';
import { useSavePageLayout, useUiLayout } from '@/lib/ui-layout';
import { t } from '@/i18n';
import { Button } from './ui';

export interface Block {
  id: string;
  title: string;
  /** Standart kenglik 12 ustunli to'rda (3–12) */
  span: number;
  node: ReactNode;
}

const MIN_SPAN = 3;
const MAX_SPAN = 12;
const clamp = (n: number) => Math.max(MIN_SPAN, Math.min(MAX_SPAN, n));

/** Saqlangan joylashuv + standart bloklar → ko'rinadigan tartib (yangi bloklar oxirida) */
function resolve(blocks: Block[], saved: PageLayout | undefined) {
  const ids = blocks.map((b) => b.id);
  const order = [
    ...(saved?.order ?? []).filter((id) => ids.includes(id)),
    ...ids.filter((id) => !saved?.order.includes(id)),
  ];
  const spans: Record<string, number> = {};
  for (const b of blocks) spans[b.id] = clamp(saved?.spans[b.id] ?? b.span);
  const hidden = (saved?.hidden ?? []).filter((id) => ids.includes(id));
  return { order, spans, hidden };
}

/**
 * Sahifa bloklari 12 ustunli to'rda. "Joylashuvni sozlash" rejimida xodim bloklarni
 * sichqoncha bilan surib tartiblaydi, o'ng chetidan tortib kengligini o'zgartiradi va yashiradi.
 * Joylashuv xodim bo'yicha serverda saqlanadi.
 */
export function BlockGrid({ page, blocks }: { page: string; blocks: Block[] }) {
  const layout = useUiLayout();
  const save = useSavePageLayout(page);
  const [editing, setEditing] = useState(false);
  const [drag, setDrag] = useState<{ id: string; over: string | null; after: boolean } | null>(
    null,
  );
  const [live, setLive] = useState<{ id: string; span: number } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const saved = layout.data?.[page];
  const { order, spans, hidden } = resolve(blocks, saved);
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const commit = (p: Partial<PageLayout>) => save({ order, spans, hidden, ...p });

  const drop = (targetId: string, after: boolean) => {
    if (!drag || drag.id === targetId) return;
    const rest = order.filter((id) => id !== drag.id);
    const i = rest.indexOf(targetId) + (after ? 1 : 0);
    commit({ order: [...rest.slice(0, i), drag.id, ...rest.slice(i)] });
  };

  const startResize = (id: string, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const grid = gridRef.current;
    if (!grid) return;
    const colW = grid.getBoundingClientRect().width / MAX_SPAN;
    const startX = e.clientX;
    const startSpan = spans[id]!;
    let current = startSpan;
    const move = (ev: PointerEvent) => {
      current = clamp(Math.round(startSpan + (ev.clientX - startX) / colW));
      setLive({ id, span: current });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setLive(null);
      if (current !== startSpan) commit({ spans: { ...spans, [id]: current } });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const visible = order.filter((id) => !hidden.includes(id));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {editing && (
          <>
            <span className="text-muted-foreground mr-auto text-sm">{t('layout.hint')}</span>
            <Button size="sm" variant="amber" onClick={() => save(null)}>
              <RotateCcw className="h-4 w-4" />
              {t('layout.reset')}
            </Button>
          </>
        )}
        <Button
          size="sm"
          variant={editing ? 'default' : 'outline'}
          onClick={() => setEditing((v) => !v)}
        >
          <LayoutDashboard className="h-4 w-4" />
          {editing ? t('layout.done') : t('layout.edit')}
        </Button>
      </div>

      {editing && hidden.length > 0 && (
        <div className="border-border flex flex-wrap items-center gap-2 rounded-xl border border-dashed p-3">
          <span className="text-muted-foreground text-xs font-semibold">{t('layout.hidden')}</span>
          {hidden.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => commit({ hidden: hidden.filter((h) => h !== id) })}
              className="border-border hover:border-primary hover:text-primary flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold"
            >
              <Eye className="h-3.5 w-3.5" />
              {byId.get(id)?.title}
            </button>
          ))}
        </div>
      )}

      <div ref={gridRef} className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {visible.map((id) => {
          const b = byId.get(id)!;
          const span = live?.id === id ? live.span : spans[id]!;
          const isOver = drag?.over === id && drag.id !== id;
          return (
            <div
              key={id}
              className={cn('block-cell relative min-w-0', editing && 'select-none')}
              style={{ '--span': span } as CSSProperties}
              draggable={editing}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move';
                setDrag({ id, over: null, after: false });
              }}
              onDragOver={(e) => {
                if (!drag) return;
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                const after = e.clientX - r.left > r.width / 2;
                if (drag.over !== id || drag.after !== after) setDrag({ ...drag, over: id, after });
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (drag?.over) drop(drag.over, drag.after);
                setDrag(null);
              }}
              onDragEnd={() => setDrag(null)}
            >
              {editing && (
                <div className="bg-primary text-primary-foreground absolute -top-3 left-3 z-10 flex cursor-grab items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold shadow active:cursor-grabbing">
                  <GripVertical className="h-3.5 w-3.5" />
                  {b.title}
                  <span className="tabular opacity-75">· {span}/12</span>
                  <button
                    type="button"
                    title={t('layout.hide')}
                    aria-label={t('layout.hide')}
                    onClick={() => commit({ hidden: [...hidden, id] })}
                    className="ml-1 rounded-full p-0.5 hover:bg-white/20"
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              <div
                className={cn(
                  'h-full rounded-xl transition-shadow',
                  editing &&
                    'outline-primary/50 pointer-events-none outline-2 outline-offset-4 outline-dashed',
                  drag?.id === id && 'opacity-40',
                )}
              >
                {b.node}
              </div>
              {isOver && (
                <div
                  className={cn(
                    'bg-primary absolute top-0 bottom-0 z-20 w-1 rounded-full',
                    drag!.after ? '-right-2.5' : '-left-2.5',
                  )}
                />
              )}
              {editing && (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  title={t('layout.resize')}
                  onPointerDown={(e) => startResize(id, e)}
                  className="bg-primary text-primary-foreground absolute top-1/2 -right-2 z-10 hidden h-12 w-4 -translate-y-1/2 cursor-col-resize place-items-center rounded-full shadow lg:grid"
                >
                  <MoveHorizontal className="h-3 w-3" />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
