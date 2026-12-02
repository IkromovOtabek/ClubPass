import { uz, type TextKey } from './uz';

export type { TextKey };

/** Matn kaliti → o'zbekcha matn; `{nom}` o'rinbosarlari `params` bilan to'ldiriladi. */
export function t(key: TextKey, params?: Record<string, string | number>): string {
  const text: string = uz[key];
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (m, name: string) =>
    name in params ? String(params[name]) : m,
  );
}

/** Dinamik kalit (masalan, server qaytargan holat): topilmasa — o'zi */
export function tMaybe(key: string, params?: Record<string, string | number>): string {
  return key in uz ? t(key as TextKey, params) : key;
}
