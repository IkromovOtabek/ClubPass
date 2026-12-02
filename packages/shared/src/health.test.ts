import { describe, expect, it } from 'vitest';
import { macAddressSchema, pcIssues } from './ws-events';

describe('PC holati', () => {
  it("chegaradan o'tgan ko'rsatkichlar nosozlik bo'ladi", () => {
    expect(pcIssues({ diskFreePct: 50, cpuTempC: 60, mouse: true, keyboard: true })).toEqual([]);
    expect(
      pcIssues({ diskFreePct: 5, cpuTempC: 90, ramUsedPct: 97, mouse: false, pingMs: 300 }),
    ).toEqual(['DISK_LOW', 'CPU_HOT', 'RAM_HIGH', 'NO_MOUSE', 'SLOW_NET']);
    expect(pcIssues(null)).toEqual([]);
  });

  it('MAC manzil bir xil formatga keltiriladi', () => {
    expect(macAddressSchema.parse('aa-bb-cc-dd-ee-0f')).toBe('AA:BB:CC:DD:EE:0F');
    expect(macAddressSchema.safeParse('aa:bb:cc').success).toBe(false);
  });
});
