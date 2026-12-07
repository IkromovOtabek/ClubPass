import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PC_SECURITY,
  PC_SECURITY_PRESETS,
  parsePcSecurity,
  pcSecurityPreset,
} from './pc-security';

describe('pc-security', () => {
  it("buzilgan yoki bo'sh qiymat — standart siyosat", () => {
    expect(parsePcSecurity(null)).toEqual(DEFAULT_PC_SECURITY);
    expect(parsePcSecurity({ blockSystemTools: 'ha' })).toEqual(DEFAULT_PC_SECURITY);
  });

  it("tayyor to'plamni aniqlaydi", () => {
    expect(pcSecurityPreset(DEFAULT_PC_SECURITY)).toBe('STANDARD');
    expect(pcSecurityPreset({ ...PC_SECURITY_PRESETS.STRICT, allowedApps: ['discord'] })).toBe(
      'STRICT',
    );
    expect(pcSecurityPreset({ ...DEFAULT_PC_SECURITY, blockUsbStorage: true })).toBeNull();
  });
});
