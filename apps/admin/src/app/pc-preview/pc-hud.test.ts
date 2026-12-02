import { describe, expect, it } from 'vitest';
import { secondsLeft } from './pc-hud';
import type { AgentSession } from './use-agent';

const base: AgentSession = {
  id: 's1',
  payMode: 'WALLET',
  startedAt: 0,
  paidUntil: 60_000,
  balance: '1000000', // 10 000 so'm
  totalCharged: '16667',
  pricePerMinute: '16667',
  prepaidMinutes: null,
  prepaidAmount: null,
};

describe('secondsLeft', () => {
  it("hamyon: to'langan daqiqa qoldig'i + balans yetadigan daqiqalar", () => {
    // 1 000 000 / 16 667 = 59 daqiqa; paidUntil'gacha 30 s
    expect(secondsLeft(base, 30_000)).toBe(30 + 59 * 60);
  });

  it('naqd, kelishilgan daqiqalar: boshlanishdan hisoblanadi', () => {
    const s = { ...base, payMode: 'CASH' as const, prepaidMinutes: 30 };
    expect(secondsLeft(s, 10 * 60_000)).toBe(20 * 60);
    expect(secondsLeft(s, 40 * 60_000)).toBe(0);
  });

  it('naqd, "Chiqquncha" — cheksiz (null)', () => {
    expect(secondsLeft({ ...base, payMode: 'CASH' }, 5_000)).toBeNull();
  });
});
