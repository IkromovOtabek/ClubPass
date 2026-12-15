'use client';

import { Fragment, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import {
  LOCALES,
  getLocale,
  loadSavedLocale,
  setLocale,
  subscribeLocale,
  t,
  type Locale,
} from '@/i18n';
import { cn } from '@/lib/cn';

export function useLocale(): Locale {
  return useSyncExternalStore(subscribeLocale, getLocale, () => 'uz' as const);
}

/**
 * Saqlangan tilni mount'dan keyin qo'llaydi va til o'zgarganda ichidagi daraxtni qayta chizadi
 * (`t()` modul darajasidagi holatni o'qiydi). Query keshi tashqarida — ma'lumotlar saqlanadi.
 */
export function LocaleGate({ children }: { children: ReactNode }) {
  const locale = useLocale();
  useEffect(() => loadSavedLocale(), []);
  return <Fragment key={locale}>{children}</Fragment>;
}

/** UZ | RU almashtirgich */
export function LanguageSwitch({
  className,
  tone = 'light',
}: {
  className?: string;
  tone?: 'light' | 'dark';
}) {
  const locale = useLocale();
  return (
    <div
      role="group"
      aria-label={t('lang.label')}
      className={cn(
        'inline-flex rounded-lg border p-0.5 text-xs font-bold',
        tone === 'dark' ? 'border-white/15 bg-black/30' : 'border-border bg-card',
        className,
      )}
    >
      {LOCALES.map((l) => (
        <button
          key={l}
          type="button"
          title={t(`lang.${l}`)}
          onClick={() => setLocale(l)}
          className={cn(
            'rounded-md px-2.5 py-1 uppercase transition-colors',
            locale === l
              ? tone === 'dark'
                ? 'bg-cyan-300 text-black'
                : 'bg-primary text-primary-foreground'
              : tone === 'dark'
                ? 'text-white/60 hover:text-white'
                : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {l}
        </button>
      ))}
    </div>
  );
}
