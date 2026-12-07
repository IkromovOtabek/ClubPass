import { describe, expect, it } from 'vitest';
import { detectDelimiter, parseCsv, sumToTiyinLoose } from './csv';

describe('csv', () => {
  it("ajratgichni aniqlaydi va qo'shtirnoqlarni o'qiydi", () => {
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(detectDelimiter('a,b\n1,2')).toBe(',');
    expect(
      parseCsv(
        '\uFEFFTel;Ism;Balans\r\n"90 123 45 67";"Ali ""Pro""";12 500\n\n998901112233;Vali;0\n',
      ),
    ).toEqual([
      ['Tel', 'Ism', 'Balans'],
      ['90 123 45 67', 'Ali "Pro"', '12 500'],
      ['998901112233', 'Vali', '0'],
    ]);
  });

  it("summani tiyinga o'tkazadi", () => {
    expect(sumToTiyinLoose('12 500')).toBe('1250000');
    expect(sumToTiyinLoose('12500,5')).toBe('1250050');
    expect(sumToTiyinLoose("3 000 so'm")).toBe('300000');
    expect(sumToTiyinLoose('')).toBe('0');
    expect(sumToTiyinLoose('-100')).toBeNull();
  });
});
