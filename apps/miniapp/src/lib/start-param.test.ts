import { parsePcStartParam, tokenFromQrText } from './start-param';

const token = 'AbCdEfGhIjKlMnOpQrStUv-_';

describe('startapp parametri', () => {
  it('pc_<token> ni ajratadi', () => {
    expect(parsePcStartParam('pc_' + token)).toBe(token);
  });

  it("noto'g'ri qiymatlarni rad etadi", () => {
    expect(parsePcStartParam(undefined)).toBeNull();
    expect(parsePcStartParam(token)).toBeNull();
    expect(parsePcStartParam('pc_short')).toBeNull();
    expect(parsePcStartParam('pc_' + token + '<script>')).toBeNull();
  });

  it('skaner matnidan (t.me havolasi) tokenni oladi', () => {
    expect(tokenFromQrText('https://t.me/clubpass_bot/app?startapp=pc_' + token)).toBe(token);
    expect(tokenFromQrText('https://example.com/')).toBeNull();
    expect(tokenFromQrText('salom')).toBeNull();
  });
});
