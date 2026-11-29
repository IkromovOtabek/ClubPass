import { describe, expect, it } from 'vitest';
import { sumToTiyin } from './money';

describe('sumToTiyin', () => {
  it("so'mni tiyinga o'giradi", () => {
    expect(sumToTiyin(15000)).toBe(1_500_000n);
    expect(sumToTiyin(0n)).toBe(0n);
  });

  it("kasr so'mni rad etadi", () => {
    expect(() => sumToTiyin(1.5)).toThrow();
  });
});
