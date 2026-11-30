import { describe, expect, it } from 'vitest';
import { formatSum } from './format';
import { sumToTiyin } from './money';

describe('formatSum', () => {
  it("tiyinni so'mga formatlaydi", () => {
    expect(formatSum(1_250_000n)).toBe("12 500 so'm");
    expect(formatSum('16667')).toBe("166,67 so'm");
    expect(formatSum(5n, '')).toBe('0,05');
    expect(formatSum(-100_000_000n)).toBe("−1 000 000 so'm");
  });
});

describe('sumToTiyin', () => {
  it("so'mni tiyinga o'giradi", () => {
    expect(sumToTiyin(15000)).toBe(1_500_000n);
    expect(sumToTiyin(0n)).toBe(0n);
  });

  it("kasr so'mni rad etadi", () => {
    expect(() => sumToTiyin(1.5)).toThrow();
  });
});
