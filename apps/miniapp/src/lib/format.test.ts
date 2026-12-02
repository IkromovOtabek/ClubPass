import { formatDuration, minutesLeft, sumInputToTiyin } from './format';

describe('format', () => {
  it('davomiylik', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(75)).toBe('01:15');
    expect(formatDuration(3725)).toBe('1:02:05');
  });

  it('balans yetadigan daqiqalar', () => {
    const now = new Date('2026-11-30T10:00:00Z');
    const paidUntil = new Date('2026-11-30T10:00:30Z');
    expect(minutesLeft(1000n, 100n, paidUntil, now)).toBe(10);
    expect(minutesLeft(50n, 100n, new Date('2026-11-30T10:01:00Z'), now)).toBe(1);
    expect(minutesLeft(1000n, 0n, paidUntil, now)).toBe(0);
  });

  it("so'm kiritish → tiyin", () => {
    expect(sumInputToTiyin('10 000')).toBe('1000000');
    expect(sumInputToTiyin('5000,5')).toBe('500050');
    expect(sumInputToTiyin('0')).toBeNull();
    expect(sumInputToTiyin('1.234')).toBeNull();
    expect(sumInputToTiyin('abc')).toBeNull();
  });
});
