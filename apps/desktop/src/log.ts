import { app } from 'electron';
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MAX_BYTES = 1024 * 1024;

/**
 * Qisqa jurnal: userData/logs/desktop.log (1 MB dan oshsa desktop.old.log ga o'tadi).
 * Bildirishnomalar va yangilanish hodisalari — muammoni aniqlash uchun. Token/parol yozilmaydi.
 */
export function log(...parts: unknown[]): void {
  const line = `${new Date().toISOString()} ${parts.map((p) => (p instanceof Error ? p.message : String(p))).join(' ')}\n`;
  if (!app.isPackaged) process.stdout.write(line);
  try {
    const dir = join(app.getPath('userData'), 'logs');
    const file = join(dir, 'desktop.log');
    mkdirSync(dir, { recursive: true });
    try {
      if (statSync(file).size > MAX_BYTES) renameSync(file, join(dir, 'desktop.old.log'));
    } catch {
      // fayl hali yo'q
    }
    appendFileSync(file, line);
  } catch {
    // jurnal yozilmasa ham ilova ishlayveradi
  }
}
