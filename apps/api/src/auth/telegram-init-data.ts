import { createHmac, timingSafeEqual } from 'node:crypto';

export interface TelegramWebAppUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

export interface ValidatedInitData {
  user: TelegramWebAppUser;
  authDate: Date;
  startParam?: string;
}

export class InitDataError extends Error {}

/**
 * Telegram Mini App initData'ni tekshiradi
 * (core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app):
 * secret = HMAC_SHA256(key="WebAppData", botToken); hash = HMAC_SHA256(secret, data_check_string).
 */
export function validateInitData(
  initData: string,
  botToken: string,
  maxAgeSec: number,
  now: Date = new Date(),
): ValidatedInitData {
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) throw new InitDataError("hash yo'q yoki noto'g'ri");
  params.delete('hash');

  const expected = signInitData(params, botToken);
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) {
    throw new InitDataError('imzo mos emas');
  }

  const authDateSec = Number(params.get('auth_date'));
  if (!Number.isInteger(authDateSec) || authDateSec <= 0) throw new InitDataError("auth_date yo'q");
  const ageSec = now.getTime() / 1000 - authDateSec;
  if (ageSec > maxAgeSec) throw new InitDataError("initData muddati o'tgan");

  const rawUser = params.get('user');
  if (!rawUser) throw new InitDataError("user yo'q");
  let user: TelegramWebAppUser;
  try {
    user = JSON.parse(rawUser) as TelegramWebAppUser;
  } catch {
    throw new InitDataError("user JSON noto'g'ri");
  }
  if (!Number.isSafeInteger(user.id) || user.id <= 0) throw new InitDataError("user.id noto'g'ri");

  return {
    user,
    authDate: new Date(authDateSec * 1000),
    startParam: params.get('start_param') ?? undefined,
  };
}

/** data_check_string'ni imzolaydi (hash'siz parametrlar). Testlarda initData yasash uchun ham ishlatiladi. */
export function signInitData(params: URLSearchParams, botToken: string): Buffer {
  const dataCheckString = [...params.entries()]
    .filter(([k]) => k !== 'hash')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => k + '=' + v)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  return createHmac('sha256', secret).update(dataCheckString).digest();
}
