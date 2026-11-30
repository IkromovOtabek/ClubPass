// Zod'siz yordamchilar — brauzer (Mini App) bundle'iga faqat shu fayl kiradi: '@clubpass/shared/format'

/** 1 so'm = 100 tiyin */
export const TIYIN_PER_SUM = 100n;

/**
 * Tiyin → o'qiladigan so'm: 1250000n → "12 500 so'm", 16667n → "166,67 so'm".
 * Bot xabarlari va Mini App bir xil formatdan foydalanadi.
 */
export function formatSum(tiyin: bigint | string, unit = "so'm"): string {
  const value = typeof tiyin === 'string' ? BigInt(tiyin) : tiyin;
  const abs = value < 0n ? -value : value;
  const whole = (abs / TIYIN_PER_SUM).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  const frac = abs % TIYIN_PER_SUM;
  const text = frac === 0n ? whole : whole + ',' + frac.toString().padStart(2, '0');
  return (value < 0n ? '−' : '') + text + (unit ? '\u00a0' + unit : '');
}
