import { describe, expect, it } from 'vitest';
import {
  discountedPrice,
  discountPctFor,
  discountTiersSchema,
  roundUpTo,
  weekdayBit,
  WEEKEND_MASK,
} from './pricing';

describe('narx qoidalari', () => {
  it('yuqoriga yaxlitlash', () => {
    expect(roundUpTo(16_667n, 50_000n)).toBe(50_000n);
    expect(roundUpTo(50_000n, 50_000n)).toBe(50_000n);
    expect(roundUpTo(50_001n, 50_000n)).toBe(100_000n);
    expect(roundUpTo(12_345n, 0n)).toBe(12_345n);
    expect(roundUpTo(0n, 50_000n)).toBe(0n);
  });

  it('hafta kuni bitlari', () => {
    expect(weekdayBit(0)).toBe(1);
    expect(weekdayBit(6)).toBe(64);
    expect(WEEKEND_MASK & weekdayBit(5)).toBeTruthy();
    expect(WEEKEND_MASK & weekdayBit(4)).toBe(0);
  });

  it("o'ynalgan soatga mos eng katta chegirma", () => {
    const tiers = [
      { hours: 10, pct: 5 },
      { hours: 50, pct: 10 },
    ];
    expect(discountPctFor(tiers, 9 * 60 + 59)).toBe(0);
    expect(discountPctFor(tiers, 10 * 60)).toBe(5);
    expect(discountPctFor(tiers, 100 * 60)).toBe(10);
    expect(discountPctFor([], 1000)).toBe(0);
  });

  it('chegirmali narx yuqoriga yaxlitlanadi', () => {
    expect(discountedPrice(100n, 10)).toBe(90n);
    expect(discountedPrice(16_667n, 5)).toBe(15_834n);
    expect(discountedPrice(1n, 50)).toBe(1n);
    expect(discountedPrice(100n, 0)).toBe(100n);
  });

  it('takroriy soatli chegirma rad etiladi', () => {
    expect(
      discountTiersSchema.safeParse([
        { hours: 10, pct: 5 },
        { hours: 10, pct: 7 },
      ]).success,
    ).toBe(false);
  });
});
