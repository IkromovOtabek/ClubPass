'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Check, LayoutTemplate } from 'lucide-react';
import {
  PC_THEMES,
  PC_THEME_SPECS,
  pcThemeOf,
  type PcTheme,
  type PcThemeLayout,
} from '@clubpass/shared';
import { useClub } from '@/lib/club';
import { useClubMutation } from '@/lib/queries';
import { pcBackgroundStyle } from '@/lib/pc-backgrounds';
import { ARENA_CLIP } from '@/lib/pc-themes';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import { Card, CardHeader } from '@/components/ui';

/** Shablonning kichik namunasi: joylashuv va urg'u ranglari (klub foni ustida) */
function ThemeThumb({ theme, background }: { theme: PcTheme; background: string | null }) {
  const spec = PC_THEME_SPECS[theme];
  const tile = (i: number, cls = '') => (
    <div
      key={i}
      className={cn('rounded-[3px] border', cls)}
      style={{
        aspectRatio: String(spec.tileRatio),
        borderColor: i === 0 ? spec.primary : 'rgba(255,255,255,0.25)',
        background: `linear-gradient(160deg, ${i % 2 ? spec.secondary : spec.primary}55, #0008)`,
      }}
    />
  );
  const title = (
    <div
      className="h-1.5 w-10 rounded-full"
      style={{
        background: spec.primary,
        boxShadow: spec.glow ? `0 0 6px ${spec.primary}` : 'none',
      }}
    />
  );
  const layouts: Record<PcThemeLayout, React.ReactNode> = {
    grid: (
      <div className="flex flex-col gap-1.5">
        {title}
        <div className={cn('grid gap-1', spec.tileWidth < 180 ? 'grid-cols-6' : 'grid-cols-4')}>
          {Array.from({ length: spec.tileWidth < 180 ? 12 : 8 }, (_, i) => tile(i))}
        </div>
      </div>
    ),
    posters: (
      <div className="relative flex flex-col gap-1.5">
        <div
          className="absolute -inset-2 opacity-40 blur-md"
          style={{
            background: `radial-gradient(circle at 30% 40%, ${spec.primary}, transparent 60%)`,
          }}
        />
        {title}
        <div className="relative grid grid-cols-3 gap-1.5">{[0, 1, 2].map((i) => tile(i))}</div>
      </div>
    ),
    sidebar: (
      <div className="flex gap-1.5">
        <div className="flex w-8 flex-col gap-1 rounded-[3px] bg-black/40 p-1">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-1 rounded-full"
              style={{ background: i === 0 ? spec.primary : 'rgba(255,255,255,0.3)' }}
            />
          ))}
        </div>
        <div className="grid flex-1 grid-cols-5 gap-1">
          {Array.from({ length: 10 }, (_, i) => tile(i))}
        </div>
      </div>
    ),
    rows: (
      <div className="flex flex-col gap-1.5">
        <div className="grid grid-cols-3 gap-1">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="aspect-video rounded-[3px] border"
              style={{
                borderColor: i === 0 ? spec.primary : 'rgba(255,255,255,0.25)',
                background: `linear-gradient(120deg, ${i % 2 ? spec.secondary : spec.primary}88, #0009)`,
              }}
            />
          ))}
        </div>
        <div className="flex gap-1 overflow-hidden">
          {Array.from({ length: 7 }, (_, i) => tile(i + 1, 'w-[12%] shrink-0'))}
        </div>
      </div>
    ),
    hero: (
      <div className="flex flex-col gap-1.5">
        <div
          className="h-7"
          style={{
            clipPath: ARENA_CLIP(5),
            background: `linear-gradient(90deg, #000c 10%, transparent 70%), linear-gradient(120deg, ${spec.primary}aa, ${spec.secondary}aa)`,
          }}
        />
        <div className="grid grid-cols-6 gap-1">
          {Array.from({ length: 6 }, (_, i) => (
            <div
              key={i}
              style={{
                aspectRatio: String(spec.tileRatio),
                clipPath: ARENA_CLIP(3),
                background: `linear-gradient(160deg, ${i % 2 ? spec.secondary : spec.primary}66, #0008)`,
                boxShadow: i === 0 ? `inset 0 0 0 1px ${spec.primary}` : undefined,
              }}
            />
          ))}
        </div>
      </div>
    ),
  };
  return (
    <div
      className="relative aspect-video w-full overflow-hidden"
      style={pcBackgroundStyle(background)}
    >
      <div className="absolute inset-0 bg-black/30" />
      {/* O'ngda sessiya paneli */}
      <div
        className="absolute top-1.5 right-1.5 bottom-1.5 w-[22%] rounded-[4px] border bg-black/60"
        style={{ borderColor: spec.primary + '66' }}
      />
      <div className="absolute top-2.5 right-[27%] left-2.5">{layouts[spec.layout]}</div>
    </div>
  );
}

/** Kompyuter ekrani shabloni: o'yinlar joylashuvi va ranglar (fon alohida tanlanadi) */
export function PcThemeCard() {
  const { club, can } = useClub();
  const qc = useQueryClient();
  const owner = can('OWNER');
  const selected = pcThemeOf(club.pcTheme);
  const save = useClubMutation<PcTheme | null>(
    (pcTheme) => ({ path: '', method: 'PATCH', body: { pcTheme } }),
    {
      success: t('common.saved'),
      onSuccess: () => void qc.invalidateQueries({ queryKey: ['clubs'] }),
    },
  );
  return (
    <Card>
      <CardHeader title={t('settings.pcTheme')} icon={LayoutTemplate} tone="violet">
        <p className="text-muted-foreground text-xs">{t('settings.pcThemeHint')}</p>
      </CardHeader>
      <div className="grid grid-cols-2 gap-3 px-5 pb-5 sm:grid-cols-3 xl:grid-cols-5">
        {PC_THEMES.map((th) => (
          <button
            key={th}
            type="button"
            disabled={!owner || save.isPending}
            onClick={() => save.mutate(th === 'neon' ? null : th)}
            className="group flex flex-col gap-1.5 text-left disabled:cursor-not-allowed"
          >
            <div
              className={cn(
                'relative overflow-hidden rounded-lg ring-2 transition',
                selected === th ? 'ring-primary' : 'ring-transparent group-hover:ring-border',
              )}
            >
              <ThemeThumb theme={th} background={club.pcBackground} />
              {selected === th && (
                <Check className="bg-primary text-primary-foreground absolute top-1.5 left-1.5 h-5 w-5 rounded-full p-0.5" />
              )}
            </div>
            <span className="text-xs font-semibold">{t(`settings.theme.${th}`)}</span>
            <span className="text-muted-foreground text-[11px] leading-snug">
              {t(`settings.theme.${th}.hint`)}
            </span>
          </button>
        ))}
      </div>
    </Card>
  );
}
