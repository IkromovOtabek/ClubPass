import type { CSSProperties } from 'react';
import { PC_THEME_SPECS, type PcThemeSpec } from '@clubpass/shared';

/**
 * PC ekrani shablon ranglari: Tailwind v4 ranglari CSS o'zgaruvchilari, shuning uchun ekran
 * ildizida `cyan` (asosiy urg'u) va `fuchsia` (ikkinchi urg'u) shkalasi shablon rangiga almashadi.
 * Neon — Tailwind'ning o'z ranglari.
 */
export function pcThemeVars({ primary, secondary }: PcThemeSpec): CSSProperties {
  const neon = PC_THEME_SPECS.neon;
  if (primary === neon.primary && secondary === neon.secondary) return {};
  const light = (c: string, white: number) => `color-mix(in srgb, ${c} ${100 - white}%, white)`;
  return {
    '--color-cyan-100': light(primary, 80),
    '--color-cyan-200': light(primary, 55),
    '--color-cyan-300': light(primary, 15),
    '--color-cyan-400': primary,
    '--color-fuchsia-200': light(secondary, 55),
    '--color-fuchsia-300': light(secondary, 15),
    '--color-fuchsia-400': secondary,
  } as CSSProperties;
}

/** Arena shabloni: qarama-qarshi ikki burchagi qiya kesilgan shakl (`clip-path`) */
export const ARENA_CLIP = (cut: number) =>
  `polygon(0 0, calc(100% - ${cut}px) 0, 100% ${cut}px, 100% 100%, ${cut}px 100%, 0 calc(100% - ${cut}px))`;
