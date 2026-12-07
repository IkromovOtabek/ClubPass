/** Tarif tanlash va daqiqa narxi (PLAN.md 14-bo'lim: daqiqa boshida, yuqoriga yaxlitlab). */

export interface TariffLike {
  id: string;
  pricePerHour: bigint;
  activeFromMin: number | null;
  activeToMin: number | null;
  /** Hafta kunlari bitmaskasi (Du=1 … Ya=64); null/undefined — har kuni */
  weekdays?: number | null;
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

const WEEKDAY_INDEX: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

/** Klub vaqt zonasidagi hafta kuni: 0 = dushanba … 6 = yakshanba. */
export function weekdayIndex(date: Date, timeZone: string): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(date);
  return WEEKDAY_INDEX[name] ?? 0;
}

/**
 * Tarif shu kunga tegishlimi. Tunni kesuvchi oynada (22:00–06:00) yarim tundan keyingi qism
 * oyna boshlangan kunga tegishli: "juma tungi" tarifi shanba 02:00 da ham amal qiladi.
 */
function onDay(t: TariffLike, minute: number, weekday: number): boolean {
  if (t.weekdays == null) return true;
  const wraps = t.activeFromMin != null && t.activeToMin != null && t.activeFromMin > t.activeToMin;
  const day = wraps && minute < t.activeToMin! ? (weekday + 6) % 7 : weekday;
  return (t.weekdays & (1 << day)) !== 0;
}

function inWindow(t: TariffLike, minute: number): boolean {
  if (t.activeFromMin == null || t.activeToMin == null) return true;
  const from = t.activeFromMin;
  const to = t.activeToMin;
  if (from === to) return true;
  // 22:00–08:00 kabi tunni kesib o'tuvchi oyna
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}

/** Aniqlik darajasi: vaqt oynasi (2) + hafta kunlari (1) — aniqrog'i umumiysidan ustun. */
function specificity(t: TariffLike): number {
  return (t.activeFromMin != null ? 2 : 0) + (t.weekdays != null ? 1 : 0);
}

/**
 * Hozir amal qiladigan tarif: eng aniq tarif ustun (vaqt oynali > faqat hafta kunli >
 * kun bo'yi), teng holatda eng arzoni.
 */
export function selectTariff<T extends TariffLike>(
  tariffs: T[],
  now: Date,
  timeZone: string,
): T | null {
  const minute = minuteOfDay(now, timeZone);
  const weekday = weekdayIndex(now, timeZone);
  const candidates = tariffs.filter(
    (t) => t.isActive && inWindow(t, minute) && onDay(t, minute, weekday),
  );
  if (candidates.length === 0) return null;
  const top = Math.max(...candidates.map(specificity));
  const pool = candidates.filter((t) => specificity(t) === top);
  return pool.reduce((best, t) => (t.pricePerHour < best.pricePerHour ? t : best));
}
