import { describe, expect, it } from 'vitest';
import { PC_THEMES, PC_THEME_SPECS, pcThemeOf } from './pc-themes';
import { updateClubSchema } from './schemas';

describe('PC ekran shablonlari', () => {
  it('6 ta shablon, har birining ta’rifi bor', () => {
    expect(PC_THEMES).toHaveLength(6);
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
});
