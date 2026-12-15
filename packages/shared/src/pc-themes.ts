/**
 * Mijoz kompyuteri ekrani shablonlari (`Club.pcTheme`; null — neon). Shablon o'yinlar
 * joylashuvini va urg'u ranglarini belgilaydi; fon (`pcBackground`) alohida tanlanadi.
 * Windows agentida nusxasi: `ClubPass.Shell/Themes.cs` — ranglar bir xil bo'lsin.
 */
export const PC_THEMES = ['neon', 'cinema', 'library', 'showcase', 'minimal', 'arena'] as const;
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
}

export const PC_THEME_SPECS: Record<PcTheme, PcThemeSpec> = {
  neon: {
    layout: 'grid',
    primary: '#22D3EE',
    secondary: '#D946EF',
    glow: true,
    tileWidth: 210,
    tileRatio: 0.8,
  },
  cinema: {
    layout: 'posters',
    primary: '#F59E0B',
    secondary: '#EF4444',
    glow: false,
    tileWidth: 250,
    tileRatio: 2 / 3,
  },
  library: {
    layout: 'sidebar',
    primary: '#60A5FA',
    secondary: '#A78BFA',
    glow: false,
    tileWidth: 170,
    tileRatio: 2 / 3,
  },
  showcase: {
    layout: 'rows',
    primary: '#A855F7',
    secondary: '#EC4899',
    glow: true,
    tileWidth: 190,
    tileRatio: 2 / 3,
  },
  minimal: {
    layout: 'grid',
    primary: '#F1F5F9',
    secondary: '#94A3B8',
    glow: false,
    tileWidth: 150,
    tileRatio: 3 / 4,
  },
  arena: {
    layout: 'hero',
    primary: '#FF3B3B',
    secondary: '#F59E0B',
    glow: false,
    tileWidth: 180,
    tileRatio: 3 / 4,
  },
};

export function isPcTheme(v: unknown): v is PcTheme {
  return typeof v === 'string' && (PC_THEMES as readonly string[]).includes(v);
}

/** Saqlangan qiymat (null yoki noma'lum) → shablon */
export function pcThemeOf(v: string | null | undefined): PcTheme {
  return isPcTheme(v) ? v : DEFAULT_PC_THEME;
}
