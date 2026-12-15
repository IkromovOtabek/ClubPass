'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, LayoutTemplate, RotateCcw } from 'lucide-react';
import {
  PC_THEMES,
  PC_TILE_SIZES,
  pcThemeOf,
  pcThemeOptionsOf,
  resolvePcTheme,
  type PcTheme,
  type PcThemeLayout,
  type PcThemeOptions,
  type PcThemeSpec,
} from '@clubpass/shared';
import { useClub } from '@/lib/club';
import { useClubMutation } from '@/lib/queries';
import { pcBackgroundStyle } from '@/lib/pc-backgrounds';
import { ARENA_CLIP } from '@/lib/pc-themes';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import { Button, Card, CardHeader, Switch } from '@/components/ui';

/** Shablonning kichik namunasi: joylashuv va urg'u ranglari (klub foni ustida) */
function ThemeThumb({ spec, background }: { spec: PcThemeSpec; background: string | null }) {
  const angular = spec.shape === 'angular';
  const tile = (i: number, cls = '') => (
    <div
      key={i}
      className={cn('border', angular ? 'rounded-none' : 'rounded-[3px]', cls)}
      style={{
        aspectRatio: String(spec.tileRatio),
        clipPath: angular ? ARENA_CLIP(3) : undefined,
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
        {spec.banner ? (
          <div
            className={cn('h-7', !angular && 'rounded-[4px]')}
            style={{
              clipPath: angular ? ARENA_CLIP(5) : undefined,
              background: `linear-gradient(90deg, #000c 10%, transparent 70%), linear-gradient(120deg, ${spec.primary}aa, ${spec.secondary}aa)`,
              boxShadow: spec.glow ? `0 0 8px ${spec.primary}88` : undefined,
            }}
          />
        ) : (
          title
        )}
        <div className={cn('grid gap-1', thumbCols(spec))}>
          {Array.from({ length: thumbCount(spec) }, (_, i) => (
            <div
              key={i}
              className={angular ? undefined : 'rounded-[3px]'}
              style={{
                aspectRatio: String(spec.tileRatio),
                clipPath: angular ? ARENA_CLIP(3) : undefined,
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

/** Namunadagi karta soni karta o'lchamiga qarab (katta — kamroq sig'adi) */
const thumbCols = (s: PcThemeSpec) =>
  s.tileWidth >= 210 ? 'grid-cols-5' : s.tileWidth < 160 ? 'grid-cols-7' : 'grid-cols-6';
const thumbCount = (s: PcThemeSpec) => (s.tileWidth >= 210 ? 5 : s.tileWidth < 160 ? 14 : 12);

/** Tez tanlash uchun ranglar */
const SWATCHES = [
  '#FF3B3B',
  '#F97316',
  '#FACC15',
  '#A3E635',
  '#22D3EE',
  '#3B82F6',
  '#A855F7',
  '#F472B6',
  '#F1F5F9',
];

/** Kompyuter ekrani shabloni: o'yinlar joylashuvi va ranglar (fon alohida tanlanadi) */
export function PcThemeCard() {
  const { club, can } = useClub();
  const qc = useQueryClient();
  const owner = can('OWNER');
  const selected = pcThemeOf(club.pcTheme);
  const savedOptions = pcThemeOptionsOf(club.pcThemeOptions);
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
              <ThemeThumb
                spec={resolvePcTheme(th, selected === th ? savedOptions : null)}
                background={club.pcBackground}
              />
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
      <ThemeCustomizer
        key={selected + JSON.stringify(savedOptions)}
        theme={selected}
        saved={savedOptions}
        background={club.pcBackground}
        owner={owner}
      />
    </Card>
  );
}

/** «Temani moslash»: tanlangan temaning ranglari, karta o'lchami, shakli, nur va banneri */
function ThemeCustomizer({
  theme,
  saved,
  background,
  owner,
}: {
  theme: PcTheme;
  saved: PcThemeOptions | null;
  background: string | null;
  owner: boolean;
}) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<PcThemeOptions>(saved ?? {});
  const spec = resolvePcTheme(theme, draft);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved ?? {});
  const save = useClubMutation<PcThemeOptions | null>(
    (pcThemeOptions) => ({ path: '', method: 'PATCH', body: { pcThemeOptions } }),
    {
      success: t('common.saved'),
      onSuccess: () => void qc.invalidateQueries({ queryKey: ['clubs'] }),
    },
  );
  const set = (patch: PcThemeOptions) => setDraft((d) => ({ ...d, ...patch }));
  const color = (key: 'primary' | 'secondary') => (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold">{t(`settings.themeCustom.${key}`)}</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {SWATCHES.map((c) => (
          <button
            key={c}
            type="button"
            disabled={!owner}
            aria-label={c}
            onClick={() => set({ [key]: c })}
            className={cn(
              'h-6 w-6 rounded-full border border-black/10 ring-offset-2 ring-offset-card transition disabled:cursor-not-allowed',
              spec[key] === c && 'ring-primary ring-2',
            )}
            style={{ background: c }}
          />
        ))}
        <label
          className="border-border relative h-6 w-6 cursor-pointer overflow-hidden rounded-full border"
          title={t('settings.themeCustom.pick')}
          style={{ background: spec[key] }}
        >
          <input
            type="color"
            disabled={!owner}
            value={spec[key].toLowerCase()}
            onChange={(e) => set({ [key]: e.target.value.toUpperCase() })}
            className="absolute inset-0 cursor-pointer opacity-0"
            aria-label={t('settings.themeCustom.pick')}
          />
        </label>
        <span className="text-muted-foreground font-mono text-[11px]">{spec[key]}</span>
      </div>
    </div>
  );
  const segmented = <T extends string>(
    label: string,
    value: T,
    options: readonly T[],
    onPick: (v: T) => void,
    name: (v: T) => string,
  ) => (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold">{label}</span>
      <div className="bg-muted inline-flex self-start rounded-lg p-0.5">
        {options.map((o) => (
          <button
            key={o}
            type="button"
            disabled={!owner}
            onClick={() => onPick(o)}
            className={cn(
              'rounded-md px-3 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed',
              value === o ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground',
            )}
          >
            {name(o)}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div className="border-border grid gap-5 border-t px-5 py-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="flex flex-col gap-4">
        <div>
          <div className="text-sm font-bold">
            {t('settings.themeCustom.title', { theme: t(`settings.theme.${theme}`) })}
          </div>
          <p className="text-muted-foreground text-xs">{t('settings.themeCustom.hint')}</p>
        </div>
        {color('primary')}
        {color('secondary')}
        {segmented(
          t('settings.themeCustom.tileSize'),
          draft.tileSize ?? 'M',
          PC_TILE_SIZES,
          (tileSize) => set({ tileSize }),
          (v) => t(`settings.themeCustom.size.${v}`),
        )}
        {segmented(
          t('settings.themeCustom.shape'),
          spec.shape,
          ['rounded', 'angular'] as const,
          (shape) => set({ shape }),
          (v) => t(`settings.themeCustom.shape.${v}`),
        )}
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          <label className="flex items-center gap-2 text-xs font-semibold">
            <Switch
              checked={spec.glow}
              disabled={!owner}
              onChange={(glow) => set({ glow })}
              label={t('settings.themeCustom.glow')}
            />
            {t('settings.themeCustom.glow')}
          </label>
          {spec.layout === 'hero' && (
            <label className="flex items-center gap-2 text-xs font-semibold">
              <Switch
                checked={spec.banner}
                disabled={!owner}
                onChange={(banner) => set({ banner })}
                label={t('settings.themeCustom.banner')}
              />
              {t('settings.themeCustom.banner')}
            </label>
          )}
        </div>
        {owner && (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={!dirty}
              loading={save.isPending}
              onClick={() => save.mutate(Object.keys(draft).length ? draft : null)}
            >
              {t('common.save')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!saved && !Object.keys(draft).length}
              onClick={() => {
                setDraft({});
                if (saved) save.mutate(null);
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t('settings.themeCustom.reset')}
            </Button>
          </div>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-muted-foreground text-xs">{t('settings.themeCustom.preview')}</span>
        <div className="overflow-hidden rounded-lg">
          <ThemeThumb spec={spec} background={background} />
        </div>
      </div>
    </div>
  );
}
