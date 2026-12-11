import { app } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** userData/config.json — server manzili va qobiq sozlamalari (token emas: u panelning localStorage'ida) */
export interface DesktopConfig {
  serverUrl?: string;
  /** Qobiq matnlari tili: uz (standart) | ru */
  locale?: 'uz' | 'ru';
  /** Avtomatik yangilanish manzili (generic provider); bo'sh — yig'ishdagi DESKTOP_UPDATE_URL */
  updateUrl?: string;
  /** Birinchi ishga tushishda avtoyuklash yoqilganmi (bir marta) */
  autoStartInitialized?: boolean;
  bounds?: { x: number; y: number; width: number; height: number; maximized: boolean };
}

const file = () => join(app.getPath('userData'), 'config.json');

export function loadConfig(): DesktopConfig {
  try {
    return JSON.parse(readFileSync(file(), 'utf8')) as DesktopConfig;
  } catch {
    return {};
  }
}

export function saveConfig(cfg: DesktopConfig): void {
  writeFileSync(file(), JSON.stringify(cfg, null, 2));
}

/** Foydalanuvchi kiritgan manzilni origin'ga keltiradi; noto'g'ri bo'lsa null */
export function normalizeServerUrl(input: string): string | null {
  let raw = input.trim();
  if (!raw) return null;
  if (!/^[a-z]+:\/\//i.test(raw)) {
    // Sxema yozilmagan: lokal tarmoq manzillari — http, qolganlari — https
    const local = /^(localhost|[\w-]+\.localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i;
    raw = (local.test(raw) ? 'http://' : 'https://') + raw;
  }
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.origin;
  } catch {
    return null;
  }
}
