'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { Gamepad2, Monitor, Moon, Sun } from 'lucide-react';
import { t } from '@/i18n';
import { cn } from '@/lib/cn';
import { THEME_KEY as KEY } from '@/lib/theme-script';

/** `arena` — qorong'i temaning neon (esport) varianti: `<html class="dark arena">` */
export type ThemeMode = 'light' | 'dark' | 'arena' | 'system';

const listeners = new Set<() => void>();

function readMode(): ThemeMode {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' || v === 'arena' ? v : 'system';
  } catch {
    return 'system';
  }
}

function apply(mode: ThemeMode) {
  const dark =
    mode === 'dark' ||
    mode === 'arena' ||
    (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.classList.toggle('arena', mode === 'arena');
}

export function setThemeMode(mode: ThemeMode) {
  try {
    if (mode === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, mode);
  } catch {
    // brauzer xotirasi yopiq — faqat joriy sahifaga
  }
  apply(mode);
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Yorug' | Tizim | Qorong'i almashtirgich */
export function ThemeSwitch({ className }: { className?: string }) {
  const mode = useSyncExternalStore(subscribe, readMode, () => 'system' as const);
  // Tizim temasi o'zgarsa (kechqurun avtomatik) — "Tizim" rejimida kuzatamiz
  useEffect(() => {
    if (mode !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => apply('system');
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [mode]);
  const items = [
    { m: 'light', icon: Sun, label: t('theme.light'), color: 'text-amber-500' },
    { m: 'system', icon: Monitor, label: t('theme.system'), color: 'text-sky-500' },
    { m: 'dark', icon: Moon, label: t('theme.dark'), color: 'text-violet-500' },
    { m: 'arena', icon: Gamepad2, label: t('theme.arena'), color: 'text-primary' },
  ] as const;
  return (
    <div
      role="group"
      aria-label={t('theme.label')}
      className={cn('border-border bg-card inline-flex rounded-lg border p-0.5', className)}
    >
      {items.map(({ m, icon: Icon, label, color }) => (
        <button
          key={m}
          type="button"
          title={label}
          aria-label={label}
          aria-pressed={mode === m}
          onClick={() => setThemeMode(m)}
          className={cn(
            'rounded-md px-2 py-1 transition-colors',
            mode === m ? 'bg-muted ' + color : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <Icon className="h-3.5 w-3.5" />
        </button>
      ))}
    </div>
  );
}
