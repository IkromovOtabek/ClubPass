import { uz, type Dictionary } from './uz';

/** 'home.hello' kabi nuqtali kalitlar (faqat satr qiymatlari) */
type Leaves<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];

export type TKey = Leaves<Dictionary>;

const dict: Dictionary = uz;

/** Matn kalit bo'yicha; `{name}` o'rinlari params'dan to'ldiriladi. */
export function t(key: TKey, params?: Record<string, string | number>): string {
  let node: unknown = dict;
  for (const part of key.split('.')) node = (node as Record<string, unknown>)[part];
  const text = typeof node === 'string' ? node : key;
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
