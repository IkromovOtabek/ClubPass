import { useSyncExternalStore } from 'react';
import { getWebApp } from '../lib/telegram';
import { ru } from './ru';
import { uz, type Dictionary } from './uz';

/** 'home.hello' kabi nuqtali kalitlar (faqat satr qiymatlari) */
type Leaves<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];

export type TKey = Leaves<Dictionary>;

export const LOCALES = ['uz', 'ru'] as const;
export type Locale = (typeof LOCALES)[number];

const DICTS: Record<Locale, Dictionary> = { uz, ru };
const STORAGE_KEY = 'clubpass.miniapp.locale';

/** Saqlangan tanlov, bo'lmasa Telegram tili (ru → ruscha), aks holda o'zbekcha */
function initialLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'uz' || saved === 'ru') return saved;
  } catch {
    // localStorage yo'q
  }
  if (typeof window === 'undefined') return 'uz';
  return getWebApp()?.initDataUnsafe.user?.language_code === 'ru' ? 'ru' : 'uz';
}

let current: Locale = initialLocale();
const listeners = new Set<() => void>();

export function getLocale(): Locale {
  return current;
}

export function setLocale(locale: Locale): void {
  if (locale === current) return;
  current = locale;
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // saqlab bo'lmadi
  }
  document.documentElement.lang = locale;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLocale(): Locale {
  return useSyncExternalStore(subscribe, getLocale);
}

function lookup(dict: Dictionary, key: string): string | undefined {
  let node: unknown = dict;
  for (const part of key.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
  return typeof node === 'string' ? node : undefined;
}

/** Matn kalit bo'yicha (joriy tilda); `{name}` o'rinlari params'dan to'ldiriladi. */
export function t(key: TKey, params?: Record<string, string | number>): string {
  const text = lookup(DICTS[current], key) ?? lookup(uz, key) ?? key;
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (m, name: string) =>
    name in params ? String(params[name]) : m,
  );
}

/** Dinamik kalit (masalan, server qaytargan enum) — topilmasa fallback. */
export function tMaybe(key: string, fallback: string): string {
  const value = t(key as TKey);
  return value === key ? fallback : value;
}
