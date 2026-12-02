import { describe, expect, it } from 'vitest';
import { isPackageAvailable, packageMinutes, type PackageLike } from './package-timing';

const TZ = 'Asia/Tashkent'; // UTC+5
/** Toshkent vaqti HH:MM → Date */
const at = (hm: string) => new Date('2026-12-02T' + hm + ':00+05:00');

const threeHours: PackageLike = {
  durationMin: 180,
  endsAtMin: null,
  availableFromMin: null,
  availableToMin: null,
  isActive: true,
};
const night: PackageLike = {
  durationMin: null,
  endsAtMin: 8 * 60,
  availableFromMin: 22 * 60,
  availableToMin: 2 * 60,
  isActive: true,
};

describe('paket vaqti', () => {
  it('davomiylik — har doim bir xil', () => {
    expect(packageMinutes(threeHours, at('13:17'), TZ)).toBe(180);
    expect(isPackageAvailable(threeHours, at('03:00'), TZ)).toBe(true);
  });

  it("tungi paket: 08:00 gacha qolgan daqiqalar, tunni kesib o'tadi", () => {
    expect(packageMinutes(night, at('22:30'), TZ)).toBe(570);
    expect(packageMinutes(night, at('01:00'), TZ)).toBe(420);
  });

  it('boshlash oynasi 22:00–02:00', () => {
    expect(isPackageAvailable(night, at('21:59'), TZ)).toBe(false);
    expect(isPackageAvailable(night, at('22:00'), TZ)).toBe(true);
    expect(isPackageAvailable(night, at('01:59'), TZ)).toBe(true);
    expect(isPackageAvailable(night, at('02:00'), TZ)).toBe(false);
  });

  it('nofaol yoki tugash vaqti aynan hozir — mavjud emas', () => {
    expect(isPackageAvailable({ ...threeHours, isActive: false }, at('12:00'), TZ)).toBe(false);
    const until8 = { ...night, availableFromMin: null, availableToMin: null };
    expect(isPackageAvailable(until8, at('08:00'), TZ)).toBe(false);
  });
});
