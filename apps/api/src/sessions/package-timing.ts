import { minuteOfDay } from './tariff-selection';

export interface PackageLike {
  durationMin: number | null;
  endsAtMin: number | null;
  availableFromMin: number | null;
  availableToMin: number | null;
  isActive: boolean;
}

const DAY_MIN = 24 * 60;

/** Hozir boshlash mumkinmi: faol va (bo'lsa) boshlash oynasi ichida. Oyna tunni kesib o'tishi mumkin. */
export function isPackageAvailable(p: PackageLike, now: Date, timeZone: string): boolean {
  if (!p.isActive) return false;
  if (packageMinutes(p, now, timeZone) < 1) return false;
  if (p.availableFromMin == null || p.availableToMin == null) return true;
  const m = minuteOfDay(now, timeZone);
  const { availableFromMin: from, availableToMin: to } = p;
  if (from === to) return true;
  return from < to ? m >= from && m < to : m >= from || m < to;
}

/**
 * Paket hozir boshlansa necha daqiqa: `durationMin` yoki keyingi `endsAtMin` gacha qolgan daqiqalar
 * (klub vaqtida; 22:30 da olingan "08:00 gacha" paket — 570 daqiqa). Tugash vaqti aynan hozir
 * bo'lsa — 0 (boshlab bo'lmaydi).
 */
export function packageMinutes(p: PackageLike, now: Date, timeZone: string): number {
  if (p.durationMin != null) return p.durationMin;
  if (p.endsAtMin == null) return 0;
  return (p.endsAtMin - minuteOfDay(now, timeZone) + DAY_MIN) % DAY_MIN;
}
