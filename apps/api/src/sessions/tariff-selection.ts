/** Tarif tanlash va daqiqa narxi (PLAN.md 14-bo'lim: daqiqa boshida, yuqoriga yaxlitlab). */

export interface TariffLike {
  id: string;
  pricePerHour: bigint;
  activeFromMin: number | null;
  activeToMin: number | null;
  isActive: boolean;
}

/** Sessiyani boshlash uchun minimal balans — shuncha daqiqalik narx. */
export const MIN_START_MINUTES = 15n;
/** Balans shuncha daqiqaga yetadigan bo'lsa — ogohlantirish. */
export const WARNING_MINUTES = 5n;

/** ceil(pricePerHour / 60), tiyinda. */
export function pricePerMinute(pricePerHour: bigint): bigint {
  return (pricePerHour + 59n) / 60n;
}

/** Klub vaqt zonasidagi sutka boshidan o'tgan daqiqalar. */
export function minuteOfDay(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const h = Number(parts.find((p) => p.type === 'hour')?.value);
  const m = Number(parts.find((p) => p.type === 'minute')?.value);
  return h * 60 + m;
}

function inWindow(t: TariffLike, minute: number): boolean {
  if (t.activeFromMin == null || t.activeToMin == null) return true;
  const from = t.activeFromMin;
  const to = t.activeToMin;
  if (from === to) return true;
  // 22:00–08:00 kabi tunni kesib o'tuvchi oyna
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}

/**
 * Hozir amal qiladigan tarif: vaqt oynali tariflar kun bo'yi tarifdan ustun,
 * teng holatda eng arzoni.
 */
export function selectTariff<T extends TariffLike>(
  tariffs: T[],
  now: Date,
  timeZone: string,
): T | null {
  const minute = minuteOfDay(now, timeZone);
  const candidates = tariffs.filter((t) => t.isActive && inWindow(t, minute));
  if (candidates.length === 0) return null;
  const windowed = candidates.filter((t) => t.activeFromMin != null);
  const pool = windowed.length > 0 ? windowed : candidates;
  return pool.reduce((best, t) => (t.pricePerHour < best.pricePerHour ? t : best));
}
