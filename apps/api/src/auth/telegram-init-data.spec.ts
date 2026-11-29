import { buildInitData } from '../../test/factories';
import { TEST_BOT_TOKEN } from '../../test/test-env';
import { InitDataError, validateInitData } from './telegram-init-data';

describe('validateInitData', () => {
  const user = { id: 777000111, first_name: 'Ali' };

  it("to'g'ri imzoni qabul qiladi", () => {
    const data = validateInitData(
      buildInitData(user, { startParam: 'pc_abc' }),
      TEST_BOT_TOKEN,
      3600,
    );
    expect(data.user.id).toBe(user.id);
    expect(data.startParam).toBe('pc_abc');
  });

  it('boshqa bot tokeni bilan imzolanganini rad etadi', () => {
    const initData = buildInitData(user, { botToken: '999:OTHER' });
    expect(() => validateInitData(initData, TEST_BOT_TOKEN, 3600)).toThrow(InitDataError);
  });

  it("o'zgartirilgan ma'lumotni rad etadi", () => {
    const params = new URLSearchParams(buildInitData(user));
    params.set('user', JSON.stringify({ ...user, id: 1 }));
    expect(() => validateInitData(params.toString(), TEST_BOT_TOKEN, 3600)).toThrow(InitDataError);
  });

  it("muddati o'tganini rad etadi", () => {
    const old = buildInitData(user, { authDate: new Date(Date.now() - 2 * 3600_000) });
    expect(() => validateInitData(old, TEST_BOT_TOKEN, 3600)).toThrow(/muddati/);
  });

  it("hash'siz initData'ni rad etadi", () => {
    expect(() => validateInitData('auth_date=1&user=%7B%7D', TEST_BOT_TOKEN, 3600)).toThrow(
      InitDataError,
    );
  });
});
