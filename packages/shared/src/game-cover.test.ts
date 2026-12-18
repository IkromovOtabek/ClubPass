import { describe, expect, it } from 'vitest';
import { gameCoverNeedsContain } from './game-cover';

describe('gameCoverNeedsContain', () => {
  it('karta nisbatiga mos rasm kartani to‘liq qoplaydi', () => {
    expect(gameCoverNeedsContain(0.8, 0.8)).toBe(false);
    expect(gameCoverNeedsContain(0.75, 0.75)).toBe(false);
    expect(gameCoverNeedsContain(0.8, 0.78)).toBe(false);
  });

  it('2:3 muqova 3:4 yoki 4:5 kartada kesilmaydi', () => {
    expect(gameCoverNeedsContain(0.75, 2 / 3)).toBe(true);
    expect(gameCoverNeedsContain(0.8, 2 / 3)).toBe(true);
    expect(gameCoverNeedsContain(2 / 3, 0.75)).toBe(true);
  });

  it('banner, kvadrat va noto‘g‘ri nisbatlar ham butun ko‘rsatiladi', () => {
    expect(gameCoverNeedsContain(0.8, 16 / 9)).toBe(true);
    expect(gameCoverNeedsContain(0.8, 1)).toBe(true);
    expect(gameCoverNeedsContain(0, 1)).toBe(false);
    expect(gameCoverNeedsContain(0.8, 0)).toBe(false);
  });
});
