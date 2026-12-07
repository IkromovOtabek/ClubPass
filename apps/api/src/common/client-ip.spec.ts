import { clientIp } from './client-ip';

describe('clientIp', () => {
  it("to'g'ridan-to'g'ri ulanishda X-Forwarded-For e'tiborsiz (soxtalashtirib bo'lmaydi)", () => {
    expect(clientIp('::ffff:203.0.113.5', { 'x-forwarded-for': '1.1.1.1' })).toBe('203.0.113.5');
  });

  it("lokal proksidan: zanjirning o'ngdagi loopback bo'lmagan manzili", () => {
    expect(clientIp('127.0.0.1', { 'x-forwarded-for': '6.6.6.6, 203.0.113.5' })).toBe(
      '203.0.113.5',
    );
    // nginx → Next → API: Next ham 127.0.0.1 qo'shadi
    expect(clientIp('::1', { 'x-forwarded-for': '203.0.113.5, 127.0.0.1' })).toBe('203.0.113.5');
  });

  it("sarlavha bo'lmasa — lokal manzil", () => {
    expect(clientIp('::ffff:127.0.0.1', {})).toBe('127.0.0.1');
    expect(clientIp(undefined, {})).toBeNull();
  });
});
