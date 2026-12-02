import { formatSum as formatSumBase } from '@clubpass/shared/format';
import { getLocale, t } from '../i18n';

/** Davomiylik: 75 s → "01:15", 3725 s → "1:02:05". */
export function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? h + ':' + pad(m) + ':' + pad(sec) : pad(m) + ':' + pad(sec);
}

/** Daqiqalar: 180 → "3 soat", 570 → "9 soat 30 daq", 45 → "45 daq". */
export function formatMinutes(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return t('time.m', { m });
  return m === 0 ? t('time.h', { h }) : t('time.hm', { h, m });
}

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat(getLocale() === 'ru' ? 'ru-RU' : 'uz-UZ', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

/**
 * Balans taxminan necha daqiqaga yetadi: to'langan qoldiq + balans / daqiqa narxi.
 */
export function minutesLeft(
  balance: bigint,
  pricePerMinute: bigint,
  paidUntil: Date,
  now: Date,
): number {
  if (pricePerMinute <= 0n) return 0;
  const paidMin = Math.max(0, (paidUntil.getTime() - now.getTime()) / 60_000);
  return Math.floor(Number(balance / pricePerMinute) + paidMin);
}

/**
 * Kiritilgan so'm ("12 500", "12500,50") → tiyin satri. Float ishlatilmaydi; noto'g'ri bo'lsa null.
 */
export function sumInputToTiyin(input: string): string | null {
  const clean = input.replace(/[\s\u00a0]/g, '');
  const m = /^(\d{1,14})(?:[.,](\d{1,2}))?$/.exec(clean);
  if (!m) return null;
  const tiyin = BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0'));
  return tiyin > 0n ? tiyin.toString() : null;
}

/** Tiyin → "12 500 so'm" (birlik joriy tilda: so'm / сум) */
export function formatSum(tiyin: bigint | string, unit?: string): string {
  return formatSumBase(tiyin, unit ?? t('common.currency'));
}

/** Vaqt mintaqasining berilgan UTC paytdagi farqi, ms */
function tzOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return asUtc - Math.floor(utcMs / 60_000) * 60_000;
}

/** Klub vaqtidagi kun (YYYY-MM-DD) va sutka daqiqasi → ISO */
export function zonedToIso(ymd: string, minuteOfDay: number, timeZone: string): string {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d, Math.floor(minuteOfDay / 60), minuteOfDay % 60);
  return new Date(guess - tzOffsetMs(guess, timeZone)).toISOString();
}

/** Klub vaqtida YYYY-MM-DD (bugundan `days` kun keyin) */
export function zonedDay(timeZone: string, days = 0): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(
    new Date(Date.now() + days * 86_400_000),
  );
}

/** Klub vaqtida "02.12 18:00" yoki faqat "18:00" */
export function zonedTime(iso: string, timeZone: string, withDate = false): string {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone,
    ...(withDate && { day: '2-digit', month: '2-digit' }),
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}
