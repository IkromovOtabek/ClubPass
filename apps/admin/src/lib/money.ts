import { formatSum as formatSumBase } from '@clubpass/shared/format';
import { t } from '@/i18n';

/** Tiyin → "12 500 so'm" (birlik joriy tilda: so'm / сум) */
export function formatSum(tiyin: bigint | string, unit?: string): string {
  return formatSumBase(tiyin, unit ?? t('common.sum'));
}

/**
 * Foydalanuvchi kiritgan so'm ("12 500", "12500,50") → tiyin satri ("1250050").
 * Float ishlatilmaydi. Noto'g'ri yoki 2 xonadan ko'p kasr bo'lsa — null.
 */
export function sumInputToTiyin(input: string): string | null {
  const clean = input.replace(/[\s\u00a0]/g, '').replace(/(so'?m|сум)$/i, '');
  const m = /^(\d{1,14})(?:[.,](\d{1,2}))?$/.exec(clean);
  if (!m) return null;
  const whole = BigInt(m[1]!);
  const frac = BigInt((m[2] ?? '').padEnd(2, '0'));
  return (whole * 100n + frac).toString();
}

/** Tiyin satri → input uchun so'm ("1250050" → "12500,50") */
export function tiyinToSumInput(tiyin: string | null | undefined): string {
  if (!tiyin) return '';
  const v = BigInt(tiyin);
  const frac = v % 100n;
  return (v / 100n).toString() + (frac === 0n ? '' : ',' + frac.toString().padStart(2, '0'));
}

/** Daqiqalar → "1 soat 05 daq" */
export function formatMinutes(total: number): string {
  const h = Math.floor(total / 60);
  const m = Math.floor(total % 60);
  return h > 0 ? t('time.hm', { h, m: String(m).padStart(2, '0') }) : t('time.m', { m });
}

/** Soniyalar → "1:05:09" */
export function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Sana/vaqt: "02.12 14:05" (brauzer vaqti) */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Bugungi sana YYYY-MM-DD (brauzer vaqtida), `days` kun oldin/keyin */
export function isoDay(days = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
