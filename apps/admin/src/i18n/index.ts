import { ru } from './ru';
import { uz, type Dictionary, type TextKey } from './uz';

export type { TextKey };

export const LOCALES = ['uz', 'ru'] as const;
export type Locale = (typeof LOCALES)[number];

const DICTS: Record<Locale, Dictionary> = { uz, ru };
const STORAGE_KEY = 'clubpass.admin.locale';

/**
 * Joriy til. Server va birinchi chizishda doim 'uz' (hydration mos kelishi uchun); brauzerda
 * saqlangan til `LocaleGate` mount bo'lgach `loadSavedLocale()` bilan qo'llanadi.
 */
let current: Locale = 'uz';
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
    // saqlab bo'lmadi — faqat shu sahifa uchun
  }
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
  listeners.forEach((l) => l());
}

export function loadSavedLocale(): void {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'uz' || saved === 'ru') setLocale(saved);
  } catch {
    // localStorage yo'q
  }
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Matn kaliti → joriy tildagi matn; `{nom}` o'rinbosarlari `params` bilan to'ldiriladi. */
export function t(key: TextKey, params?: Record<string, string | number>): string {
  const text: string = DICTS[current][key] ?? uz[key];
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (m, name: string) =>
    name in params ? String(params[name]) : m,
  );
}

/** Dinamik kalit (masalan, server qaytargan holat): topilmasa — o'zi */
export function tMaybe(key: string, params?: Record<string, string | number>): string {
  return key in uz ? t(key as TextKey, params) : key;
}
