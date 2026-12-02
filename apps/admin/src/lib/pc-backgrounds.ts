import type { CSSProperties } from 'react';
import {
  PC_BACKGROUND_PRESETS,
  backgroundAssetId,
  type PcBackgroundPreset,
} from '@clubpass/shared';

export { PC_BACKGROUND_PRESETS, type PcBackgroundPreset };

/** Tayyor fonlar (kompyuter ekrani va sozlamalardagi namuna uchun bir xil) */
const PRESET_STYLES: Record<PcBackgroundPreset, string> = {
  neon: 'radial-gradient(45% 45% at 50% 55%, rgba(34,211,238,0.16), transparent), radial-gradient(35% 35% at 88% 8%, rgba(217,70,239,0.22), transparent), radial-gradient(30% 30% at 8% 95%, rgba(34,211,238,0.12), transparent), #05060a',
  aurora:
    'radial-gradient(45% 60% at 10% 20%, rgba(99,102,241,0.55), transparent), radial-gradient(40% 50% at 90% 15%, rgba(236,72,153,0.45), transparent), radial-gradient(50% 60% at 60% 100%, rgba(20,184,166,0.45), transparent), #0b1020',
  midnight:
    'radial-gradient(60% 60% at 50% 0%, rgba(59,130,246,0.28), transparent), linear-gradient(180deg, #0a1022 0%, #04060d 100%)',
  sunset:
    'radial-gradient(55% 55% at 20% 15%, rgba(249,115,22,0.45), transparent), radial-gradient(50% 50% at 85% 85%, rgba(225,29,72,0.45), transparent), #140812',
  grid: 'linear-gradient(rgba(255,255,255,0.04) 1px, transparent 1px) 0 0 / 40px 40px, linear-gradient(90deg, rgba(255,255,255,0.04) 1px, transparent 1px) 0 0 / 40px 40px, radial-gradient(50% 50% at 50% 50%, rgba(249,115,22,0.12), transparent), #0d0d10',
};

export function isPreset(v: string | null | undefined): v is PcBackgroundPreset {
  return !!v && (PC_BACKGROUND_PRESETS as readonly string[]).includes(v);
}

/** Klub sozlamasidagi qiymat → CSS fon. null/noma'lum — standart (neon). */
export function pcBackgroundStyle(value: string | null | undefined): CSSProperties {
  // Yuklangan rasm: API'dagi ochiq manzil (panel va dev PC ekrani /api proksisi orqali)
  const assetId = backgroundAssetId(value);
  if (assetId) {
    return {
      background: `linear-gradient(rgba(0,0,0,0.45), rgba(0,0,0,0.55)), url("/api/assets/${assetId}") center / cover no-repeat, #05060a`,
    };
  }
  if (value && value.startsWith('https://')) {
    return {
      background: `linear-gradient(rgba(0,0,0,0.45), rgba(0,0,0,0.55)), url("${encodeURI(value)}") center / cover no-repeat, #05060a`,
    };
  }
  return { background: PRESET_STYLES[isPreset(value) ? value : 'neon'] };
}
