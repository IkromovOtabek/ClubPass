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
