import { nextDay, zonedDayStart, zonedRange } from './zoned-date';

describe('zoned-date', () => {
  it("Toshkent (UTC+5) kun boshini UTC ga o'giradi", () => {
    expect(zonedDayStart('2026-12-01', 'Asia/Tashkent').toISOString()).toBe(
      '2026-11-30T19:00:00.000Z',
    );
  });

  it('UTC va DST bor mintaqa', () => {
    expect(zonedDayStart('2026-07-01', 'UTC').toISOString()).toBe('2026-07-01T00:00:00.000Z');
    expect(zonedDayStart('2026-07-01', 'Europe/Berlin').toISOString()).toBe(
      '2026-06-30T22:00:00.000Z',
    );
    expect(zonedDayStart('2026-01-15', 'Europe/Berlin').toISOString()).toBe(
      '2026-01-14T23:00:00.000Z',
    );
  });

  it('oy va yil oxiri', () => {
    expect(nextDay('2026-12-31')).toBe('2027-01-01');
    expect(nextDay('2028-02-28')).toBe('2028-02-29');
    const r = zonedRange('2026-12-01', '2026-12-01', 'Asia/Tashkent');
    expect(r.lt.getTime() - r.gte.getTime()).toBe(24 * 3600 * 1000);
  });
});
