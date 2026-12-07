import { describe, expect, it } from 'vitest';
import { clubAccessState, isClubUsable, registerClubSchema, normalizeUzPhone } from './platform';

describe('clubAccessState', () => {
  const now = new Date('2026-12-02T10:00:00Z');
  it("sinov muddati o'tsa — TRIAL_EXPIRED", () => {
    expect(clubAccessState({ status: 'TRIAL', trialEndsAt: '2026-12-02T10:00:00Z' }, now)).toBe(
      'TRIAL_EXPIRED',
    );
    expect(clubAccessState({ status: 'TRIAL', trialEndsAt: '2026-12-03T00:00:00Z' }, now)).toBe(
      'TRIAL',
    );
    expect(clubAccessState({ status: 'TRIAL', trialEndsAt: null }, now)).toBe('TRIAL');
  });
  it('ACTIVE va SUSPENDED muddatga qaramaydi', () => {
    expect(clubAccessState({ status: 'ACTIVE', trialEndsAt: '2020-01-01T00:00:00Z' }, now)).toBe(
      'ACTIVE',
    );
    expect(isClubUsable(clubAccessState({ status: 'SUSPENDED', trialEndsAt: null }, now))).toBe(
      false,
    );
  });
});

describe('registerClubSchema', () => {
  it('telefonni tozalaydi', () => {
    const r = registerClubSchema.parse({
      clubName: 'Arena',
      firstName: 'Ali',
      phone: '+998 90 123-45-67',
      login: 'arena.owner',
      password: '12345678',
    });
    expect(r.phone).toBe('+998901234567');
  });
});

describe('normalizeUzPhone', () => {
  it('turli yozuvlarni +998XXXXXXXXX ga keltiradi', () => {
    expect(normalizeUzPhone('90 123 45 67')).toBe('+998901234567');
    expect(normalizeUzPhone('998901234567')).toBe('+998901234567');
    expect(normalizeUzPhone('+998 (90) 123-45-67')).toBe('+998901234567');
    expect(normalizeUzPhone('8 90 1234567')).toBe('+998901234567');
    expect(normalizeUzPhone('12345')).toBeNull();
    expect(normalizeUzPhone('+7 916 123 45 67')).toBeNull();
  });
});
