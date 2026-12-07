import {
  base32Decode,
  base32Encode,
  decryptSecret,
  encryptSecret,
  generateTotpSecret,
  hotp,
  totpStep,
  verifyTotp,
} from './totp';

describe('TOTP', () => {
  // RFC 4226 ilova D: "12345678901234567890" siri uchun HOTP qiymatlari
  const rfcSecret = Buffer.from('12345678901234567890');

  it('RFC 4226 test vektorlari', () => {
    expect([0, 1, 2, 3, 9].map((c) => hotp(rfcSecret, c))).toEqual([
      '755224',
      '287082',
      '359152',
      '969429',
      '520489',
    ]);
  });

  it('base32 aylanma', () => {
    expect(base32Encode(rfcSecret)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')).toEqual(rfcSecret);
    const s = generateTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
  });

  it('±1 qadamni qabul qiladi, eski qadamni va qayta ishlatishni rad etadi', () => {
    const secret = base32Encode(rfcSecret);
    const now = new Date('2026-12-07T10:00:10Z');
    const step = totpStep(now);
    const code = hotp(rfcSecret, step);
    expect(verifyTotp(secret, code, now, null)).toBe(step);
    expect(verifyTotp(secret, hotp(rfcSecret, step - 1), now, null)).toBe(step - 1);
    expect(verifyTotp(secret, hotp(rfcSecret, step - 2), now, null)).toBeNull();
    // Shu kod ishlatilgan (lastStep = step) — qayta qabul qilinmaydi
    expect(verifyTotp(secret, code, now, step)).toBeNull();
    expect(verifyTotp(secret, 'abc123', now, null)).toBeNull();
  });

  it('sirni shifrlaydi; boshqa kalit bilan ochilmaydi', () => {
    const enc = encryptSecret('SECRET', 'app-secret-1');
    expect(enc).not.toContain('SECRET');
    expect(decryptSecret(enc, 'app-secret-1')).toBe('SECRET');
    expect(() => decryptSecret(enc, 'app-secret-2')).toThrow();
  });
});
