import { hashPassword, verifyPassword } from './password';

describe('password', () => {
  it("to'g'ri parolni tasdiqlaydi, noto'g'risini rad etadi", async () => {
    const hash = await hashPassword('secret-123');
    expect(hash.startsWith('scrypt$')).toBe(true);
    await expect(verifyPassword('secret-123', hash)).resolves.toBe(true);
    await expect(verifyPassword('secret-124', hash)).resolves.toBe(false);
  });

  it('bir xil parol uchun har xil hash (salt)', async () => {
    expect(await hashPassword('a-password')).not.toBe(await hashPassword('a-password'));
  });

  it("buzilgan hash'ni rad etadi", async () => {
    await expect(verifyPassword('x', 'md5$abc')).resolves.toBe(false);
  });
});
