import { minuteOfDay, pricePerMinute, selectTariff, type TariffLike } from './tariff-selection';

const TZ = 'Asia/Tashkent'; // UTC+5

const t = (
  id: string,
  price: bigint,
  from: number | null = null,
  to: number | null = null,
): TariffLike => ({
  id,
  pricePerHour: price,
  activeFromMin: from,
  activeToMin: to,
  isActive: true,
});

/** Toshkent vaqti bo'yicha soat:daqiqa → Date */
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 29, h - 5, m));

describe('tariff selection', () => {
  it('daqiqa narxi yuqoriga yaxlitlanadi', () => {
    expect(pricePerMinute(6000n)).toBe(100n);
    expect(pricePerMinute(6001n)).toBe(101n);
    expect(pricePerMinute(1_000_000n)).toBe(16_667n);
  });

  it('klub vaqt zonasida sutka daqiqasi', () => {
    expect(minuteOfDay(at(23, 30), TZ)).toBe(23 * 60 + 30);
    expect(minuteOfDay(at(0, 5), TZ)).toBe(5);
  });

  const day = t('day', 1_000_000n);
  const night = t('night', 700_000n, 22 * 60, 8 * 60);

  it("kunduzi — kun bo'yi tarif", () => {
    expect(selectTariff([day, night], at(14), TZ)?.id).toBe('day');
  });

  it("tunda (yarim tunni kesib o'tuvchi oyna) — tungi tarif ustun", () => {
    expect(selectTariff([day, night], at(23), TZ)?.id).toBe('night');
    expect(selectTariff([day, night], at(3), TZ)?.id).toBe('night');
    expect(selectTariff([day, night], at(8), TZ)?.id).toBe('day');
  });

  it("faol bo'lmagan yoki mos tarif yo'q — null", () => {
    expect(selectTariff([{ ...day, isActive: false }], at(14), TZ)).toBeNull();
    expect(selectTariff([night], at(14), TZ)).toBeNull();
  });

  it('hafta kuni: dam olish kunlari tarifi ustun, tunni kesuvchi oyna boshlangan kunga tegishli', () => {
    // 2026-11-27 — juma, 28 — shanba, 29 — yakshanba (Toshkent)
    const day = (d: number, h: number, m = 0) => new Date(Date.UTC(2026, 10, d, h - 5, m));
    const all = t('all', 6000n);
    const weekend = { ...t('weekend', 9000n), weekdays: 32 | 64 };
    const fridayNight = { ...t('fri-night', 4000n, 22 * 60, 6 * 60), weekdays: 16 };
    const list = [all, weekend, fridayNight];
    expect(selectTariff(list, day(27, 12), TZ)?.id).toBe('all'); // juma kunduzi
    expect(selectTariff(list, day(28, 12), TZ)?.id).toBe('weekend'); // shanba kunduzi
    expect(selectTariff(list, day(27, 23), TZ)?.id).toBe('fri-night'); // juma 23:00
    expect(selectTariff(list, day(28, 2), TZ)?.id).toBe('fri-night'); // shanba 02:00 — juma tuni
    expect(selectTariff(list, day(28, 23), TZ)?.id).toBe('weekend'); // shanba 23:00 — juma emas
    expect(selectTariff(list, day(29, 2), TZ)?.id).toBe('weekend'); // yakshanba 02:00
  });
});
