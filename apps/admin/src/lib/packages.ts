import { t } from '@/i18n';
import { minToHhmm } from './time';
import type { Package } from './types';

/** "3 soat", "1.5 soat" yoki "08:00 gacha" */
export function packageLength(p: Pick<Package, 'durationMin' | 'endsAtMin'>): string {
  if (p.durationMin !== null) {
    const h = p.durationMin / 60;
    return t('settings.packageHours', { h: Number.isInteger(h) ? h : h.toFixed(1) });
  }
  return t('settings.packageUntilValue', { time: minToHhmm(p.endsAtMin) });
}
