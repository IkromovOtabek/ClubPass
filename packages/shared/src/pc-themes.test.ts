import { describe, expect, it } from 'vitest';
import {
  PC_THEMES,
  PC_THEME_SPECS,
  pcThemeOf,
  pcThemeOptionsOf,
  resolvePcTheme,
} from './pc-themes';
import { updateClubSchema } from './schemas';

describe('PC ekran shablonlari', () => {
  it('11 ta shablon, har birining ta’rifi bor', () => {
    expect(PC_THEMES).toHaveLength(11);
    for (const th of PC_THEMES) expect(PC_THEME_SPECS[th].primary).toMatch(/^#[0-9A-F]{6}$/);
  });

  it('null va noma’lum qiymat — neon', () => {
    expect(pcThemeOf(null)).toBe('neon');
    expect(pcThemeOf('retro')).toBe('neon');
    expect(pcThemeOf('cinema')).toBe('cinema');
    expect(pcThemeOf('arena')).toBe('arena');
  });

  it('klub sozlamasida faqat ma’lum shablon', () => {
    expect(updateClubSchema.safeParse({ pcTheme: 'library' }).success).toBe(true);
    expect(updateClubSchema.safeParse({ pcTheme: null }).success).toBe(true);
    expect(updateClubSchema.safeParse({ pcTheme: 'retro' }).success).toBe(false);
  });

  it('moslamalar temani ustidan yozadi, berilmagani temadan', () => {
    const r = resolvePcTheme('arena', { primary: '#22d3ee', tileSize: 'L', banner: false });
    expect(r.primary).toBe('#22D3EE');
    expect(r.secondary).toBe(PC_THEME_SPECS.arena.secondary);
    expect(r.tileWidth).toBe(225);
    expect(r.banner).toBe(false);
    expect(r.shape).toBe('angular');
    // banner faqat hero joylashuvida
    expect(resolvePcTheme('neon', { banner: true }).banner).toBe(false);
    expect(resolvePcTheme('neon', null)).toBe(PC_THEME_SPECS.neon);
  });

  it('noto‘g‘ri moslama e’tiborsiz, sozlamada esa rad etiladi', () => {
    expect(pcThemeOptionsOf({ primary: 'red' })).toBeNull();
    expect(pcThemeOptionsOf({ glow: true })).toEqual({ glow: true });
    expect(updateClubSchema.safeParse({ pcThemeOptions: { primary: 'red' } }).success).toBe(false);
    expect(updateClubSchema.safeParse({ pcThemeOptions: { shape: 'rounded' } }).success).toBe(true);
    expect(updateClubSchema.safeParse({ pcThemeOptions: null }).success).toBe(true);
  });
});
