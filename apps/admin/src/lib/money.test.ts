import { formatElapsed, formatMinutes, sumInputToTiyin, tiyinToSumInput } from './money';

describe('money', () => {
  it("so'm kiritishni tiyinga o'giradi", () => {
    expect(sumInputToTiyin('12 500')).toBe('1250000');
    expect(sumInputToTiyin('12500,5')).toBe('1250050');
    expect(sumInputToTiyin('0.05')).toBe('5');
    expect(sumInputToTiyin("10 000 so'm")).toBe('1000000');
    expect(sumInputToTiyin('1,234')).toBeNull();
    expect(sumInputToTiyin('-5')).toBeNull();
    expect(sumInputToTiyin('abc')).toBeNull();
    expect(sumInputToTiyin('')).toBeNull();
  });

  it('teskari va vaqt formatlari', () => {
    expect(tiyinToSumInput('1250050')).toBe('12500,50');
    expect(tiyinToSumInput('1250000')).toBe('12500');
    expect(formatMinutes(65)).toBe('1 soat 05 daq');
    expect(formatMinutes(7)).toBe('7 daq');
    expect(formatElapsed(3909)).toBe('1:05:09');
  });
});
