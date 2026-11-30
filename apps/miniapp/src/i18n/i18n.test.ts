import { t, tMaybe } from './index';

describe('i18n', () => {
  it("kalit bo'yicha matn va parametrlar", () => {
    expect(t('nav.wallet')).toBe('Hamyon');
    expect(t('home.hello', { name: 'Ali' })).toBe('Salom, Ali!');
  });

  it('dinamik kalit topilmasa — fallback', () => {
    expect(tMaybe('history.reasons.NO_BALANCE', '-')).toBe('Balans tugadi');
    expect(tMaybe('history.reasons.UNKNOWN', '-')).toBe('-');
  });
});
