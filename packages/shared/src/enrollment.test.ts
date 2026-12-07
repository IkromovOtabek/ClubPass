import { describe, expect, it } from 'vitest';
import { agentEnrollSchema, deviceInfoSchema, hardwareChanged } from './enrollment';

describe('hardwareChanged', () => {
  const base = { cpu: 'i5-12400F', gpu: 'RTX 3060', ramGb: 16, osVersion: 'Win 11', diskGb: 476.9 };

  it("protsessor, videokarta yoki RAM o'zgarsa — true", () => {
    expect(hardwareChanged(base, { ...base, gpu: 'GTX 1050' })).toBe(true);
    expect(hardwareChanged(base, { ...base, cpu: 'i3-10100' })).toBe(true);
    expect(hardwareChanged(base, { ...base, ramGb: 8 })).toBe(true);
  });

  it("OS, disk, yaxlitlash farqi yoki noma'lum maydon — false", () => {
    expect(hardwareChanged(base, { ...base, osVersion: 'Win 11 24H2', diskGb: 900 })).toBe(false);
    expect(hardwareChanged(base, { ...base, ramGb: 15.9 })).toBe(false);
    expect(hardwareChanged(base, { ...base, gpu: undefined })).toBe(false);
    expect(hardwareChanged(null, base)).toBe(false);
  });
});

describe('deviceInfoSchema / agentEnrollSchema', () => {
  it('MAC normallashadi, ulanish turi standart UNKNOWN', () => {
    const v = deviceInfoSchema.parse({ hostname: 'PC-1', macAddress: 'aa-bb-cc-dd-ee-ff' });
    expect(v).toEqual({
      hostname: 'PC-1',
      macAddress: 'AA:BB:CC:DD:EE:FF',
      connectionType: 'UNKNOWN',
    });
  });

  it("bo'sh token — tokensiz o'rnatish", () => {
    const v = agentEnrollSchema.parse({
      deviceId: '7d1b6c2e-3c1a-4f4e-9a55-0d2f1c9b8a01',
      deviceSecret: 'x'.repeat(40),
      enrollToken: '',
      info: { hostname: 'PC-1' },
    });
    expect(v.enrollToken).toBeUndefined();
  });

  it('cpe_ bilan boshlanmagan token rad etiladi', () => {
    expect(
      agentEnrollSchema.safeParse({
        deviceId: '7d1b6c2e-3c1a-4f4e-9a55-0d2f1c9b8a01',
        deviceSecret: 'x'.repeat(40),
        enrollToken: 'abc',
        info: { hostname: 'PC-1' },
      }).success,
    ).toBe(false);
  });
});
