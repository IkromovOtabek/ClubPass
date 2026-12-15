import { z } from 'zod';

/**
 * Mijoz kompyuteri ekrani shablonlari (`Club.pcTheme`; null — neon). Shablon o'yinlar
 * joylashuvini va urg'u ranglarini belgilaydi; fon (`pcBackground`) alohida tanlanadi.
 * Windows agentida nusxasi: `ClubPass.Shell/Themes.cs` — ranglar bir xil bo'lsin.
 */
export const PC_THEMES = [
  'neon',
  'cinema',
  'library',
  'showcase',
  'minimal',
  'arena',
  'toxic',
  'frost',
  'royal',
  'synthwave',
  'carbon',
] as const;
export type PcTheme = (typeof PC_THEMES)[number];
export const DEFAULT_PC_THEME: PcTheme = 'neon';

/**
 * - grid — guruhlar bo'yicha kartalar to'ri (filtr chiplari)
 * - posters — katta 2:3 afishalar, orqada tanlangan o'yinning xira rasmi
 * - sidebar — chapda guruhlar ro'yxati, o'ngda ixcham to'r
 * - rows — tepada 3 ta katta tavsiya, pastda har guruh gorizontal qator
 * - hero — tepada bitta keng banner (birinchi o'yin), pastda filtr va qiya burchakli kartalar
 */
export type PcThemeLayout = 'grid' | 'posters' | 'sidebar' | 'rows' | 'hero';

export interface PcThemeSpec {
  layout: PcThemeLayout;
  /** Asosiy urg'u (sarlavha, tanlangan filtr, tugmalar) */
  primary: string;
  /** Ikkinchi urg'u (juft kartalar, zona belgisi) */
  secondary: string;
  /** Neon yorug'lik (matn va ramka soyasi) */
  glow: boolean;
  /** Karta eni (px, 1080p ekranda) va nisbati eni/bo'yi */
  tileWidth: number;
  tileRatio: number;
  /** Karta va tugmalar shakli: yumaloq yoki qiya kesilgan burchak */
  shape: PcThemeShape;
  /** hero joylashuvida tepadagi keng banner */
  banner: boolean;
}

export type PcThemeShape = 'rounded' | 'angular';

export const PC_THEME_SPECS: Record<PcTheme, PcThemeSpec> = {
  neon: {
    layout: 'grid',
    primary: '#22D3EE',
    secondary: '#D946EF',
    glow: true,
    tileWidth: 210,
    tileRatio: 0.8,
    shape: 'rounded',
    banner: false,
  },
  cinema: {
    layout: 'posters',
    primary: '#F59E0B',
    secondary: '#EF4444',
    glow: false,
    tileWidth: 250,
    tileRatio: 2 / 3,
    shape: 'rounded',
    banner: false,
  },
  library: {
    layout: 'sidebar',
    primary: '#60A5FA',
    secondary: '#A78BFA',
    glow: false,
    tileWidth: 170,
    tileRatio: 2 / 3,
    shape: 'rounded',
    banner: false,
  },
  showcase: {
    layout: 'rows',
    primary: '#A855F7',
    secondary: '#EC4899',
    glow: true,
    tileWidth: 190,
    tileRatio: 2 / 3,
    shape: 'rounded',
    banner: false,
  },
  minimal: {
    layout: 'grid',
    primary: '#F1F5F9',
    secondary: '#94A3B8',
    glow: false,
    tileWidth: 150,
    tileRatio: 3 / 4,
    shape: 'rounded',
    banner: false,
  },
  arena: {
    layout: 'hero',
    primary: '#FF3B3B',
    secondary: '#F59E0B',
    glow: false,
    tileWidth: 180,
    tileRatio: 3 / 4,
    shape: 'angular',
    banner: true,
  },
  toxic: hero('#A3E635', '#22C55E', true),
  frost: hero('#38BDF8', '#E0F2FE', false),
  royal: hero('#FACC15', '#A855F7', false),
  synthwave: hero('#F472B6', '#8B5CF6', true),
  carbon: hero('#E5E7EB', '#F97316', false),
};

/** Arena uslubidagi tema: banner + qiya kartalar, faqat ranglar va nur farq qiladi */
function hero(primary: string, secondary: string, glow: boolean): PcThemeSpec {
  return {
    layout: 'hero',
    primary,
    secondary,
    glow,
    tileWidth: 180,
    tileRatio: 3 / 4,
    shape: 'angular',
    banner: true,
  };
}

export function isPcTheme(v: unknown): v is PcTheme {
  return typeof v === 'string' && (PC_THEMES as readonly string[]).includes(v);
}

/** Saqlangan qiymat (null yoki noma'lum) → shablon */
export function pcThemeOf(v: string | null | undefined): PcTheme {
  return isPcTheme(v) ? v : DEFAULT_PC_THEME;
}

/**
 * Klub egasining tema moslamalari (`Club.pcThemeOptions`; null — tema o'z holicha).
 * Berilmagan maydon temadagi qiymatni oladi. Windows nusxasi: `Themes.Resolve`.
 */
const hexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Rang #RRGGBB ko‘rinishida bo‘lishi kerak');
export const PC_TILE_SIZES = ['S', 'M', 'L'] as const;
export type PcTileSize = (typeof PC_TILE_SIZES)[number];
/** Karta o'lchami → tema eniga ko'paytuvchi */
export const PC_TILE_SCALE: Record<PcTileSize, number> = { S: 0.8, M: 1, L: 1.25 };

export const pcThemeOptionsSchema = z.strictObject({
  primary: hexColor.optional(),
  secondary: hexColor.optional(),
  tileSize: z.enum(PC_TILE_SIZES).optional(),
  shape: z.enum(['rounded', 'angular']).optional(),
  glow: z.boolean().optional(),
  /** Faqat hero joylashuvida ma'noli */
  banner: z.boolean().optional(),
});
export type PcThemeOptions = z.infer<typeof pcThemeOptionsSchema>;

/** Tema + moslamalar → yakuniy ta'rif (ekran shu bilan chiziladi) */
export function resolvePcTheme(theme: PcTheme, options?: PcThemeOptions | null): PcThemeSpec {
  const base = PC_THEME_SPECS[theme];
  if (!options) return base;
  return {
    ...base,
    primary: (options.primary ?? base.primary).toUpperCase(),
    secondary: (options.secondary ?? base.secondary).toUpperCase(),
    glow: options.glow ?? base.glow,
    shape: options.shape ?? base.shape,
    banner: base.layout === 'hero' && (options.banner ?? base.banner),
    tileWidth: Math.round(base.tileWidth * PC_TILE_SCALE[options.tileSize ?? 'M']),
  };
}

/** Agent/preview'dan kelgan xom qiymat — noto'g'ri bo'lsa e'tiborsiz (tema o'z holicha) */
export function pcThemeOptionsOf(v: unknown): PcThemeOptions | null {
  const r = pcThemeOptionsSchema.safeParse(v);
  return r.success ? r.data : null;
}
