import { createHash, createHmac, randomUUID } from 'node:crypto';
import { TUYA_REGIONS, type TuyaRegion } from '@clubpass/shared';

export interface TuyaCredentials {
  region: TuyaRegion;
  clientId: string;
  secret: string;
}

export interface TuyaDevice {
  id: string;
  name: string;
  online: boolean;
}

/** Tuya javobidagi xato (msg foydalanuvchiga ko'rsatiladi) */
export class TuyaError extends Error {
  constructor(
    message: string,
    readonly code?: number | string,
  ) {
    super(message);
  }
}

interface Envelope<T> {
  success: boolean;
  result?: T;
  code?: number;
  msg?: string;
}

/** Token muddati tugashidan shuncha oldin yangilanadi */
const TOKEN_SKEW_MS = 60_000;
/** Token yaroqsiz (eskirgan yoki bekor qilingan) kodlari */
const TOKEN_INVALID_CODES = new Set([1010, 1011]);
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Tuya Cloud OpenAPI klienti (kutubxonasiz). Imzo: HMAC-SHA256(client_id + [access_token] + t +
 * nonce + stringToSign), stringToSign = METHOD \n sha256(body) \n \n url.
 * Tokenlar xotirada, client_id bo'yicha (bitta API instansiyasi — MVP).
 */
export class TuyaClient {
  private readonly tokens = new Map<string, { token: string; expiresAt: number }>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  /** Kalitlar to'g'riligini tekshiradi (token oladi). */
  async verify(c: TuyaCredentials): Promise<void> {
    this.tokens.delete(this.cacheKey(c));
    await this.token(c);
  }

  /** Loyihaga bog'langan qurilmalar (≤ 100). */
  async listDevices(c: TuyaCredentials): Promise<TuyaDevice[]> {
    const out: TuyaDevice[] = [];
    let lastId = '';
    for (let page = 0; page < 5; page++) {
      const q = 'page_size=20' + (lastId ? '&last_id=' + encodeURIComponent(lastId) : '');
      const rows = await this.call<{ id: string; name?: string; isOnline?: boolean }[]>(
        c,
        'GET',
        '/v2.0/cloud/thing/device?' + q,
      );
      for (const r of rows ?? [])
        out.push({ id: r.id, name: r.name ?? r.id, online: !!r.isOnline });
      if (!rows || rows.length < 20) break;
      lastId = rows[rows.length - 1]?.id ?? '';
      if (!lastId) break;
    }
    return out;
  }

  /** Qurilmaning yoqish-o'chirish kalitlari (mantiqiy qiymatli `switch*` kodlari). */
  async switchCodes(c: TuyaCredentials, deviceId: string): Promise<string[]> {
    const status = await this.call<{ code: string; value: unknown }[]>(
      c,
      'GET',
      '/v1.0/iot-03/devices/' + encodeURIComponent(deviceId) + '/status',
    );
    return (status ?? [])
      .filter((s) => typeof s.value === 'boolean' && s.code.startsWith('switch'))
      .map((s) => s.code);
  }

  async setSwitch(c: TuyaCredentials, deviceId: string, code: string, on: boolean): Promise<void> {
    await this.call(
      c,
      'POST',
      '/v1.0/iot-03/devices/' + encodeURIComponent(deviceId) + '/commands',
      {
        commands: [{ code, value: on }],
      },
    );
  }

  private cacheKey(c: TuyaCredentials) {
    return c.region + ':' + c.clientId;
  }

  private async token(c: TuyaCredentials): Promise<string> {
    const cached = this.tokens.get(this.cacheKey(c));
    if (cached && cached.expiresAt - TOKEN_SKEW_MS > Date.now()) return cached.token;
    const res = await this.send<{ access_token: string; expire_time: number }>(
      c,
      'GET',
      '/v1.0/token?grant_type=1',
      undefined,
      null,
    );
    if (!res?.access_token) throw new TuyaError('Tuya token olinmadi');
    this.tokens.set(this.cacheKey(c), {
      token: res.access_token,
      expiresAt: Date.now() + res.expire_time * 1000,
    });
    return res.access_token;
  }

  private async call<T>(c: TuyaCredentials, method: string, url: string, body?: unknown) {
    try {
      return await this.send<T>(c, method, url, body, await this.token(c));
    } catch (err) {
      if (err instanceof TuyaError && TOKEN_INVALID_CODES.has(Number(err.code))) {
        this.tokens.delete(this.cacheKey(c));
        return this.send<T>(c, method, url, body, await this.token(c));
      }
      throw err;
    }
  }

  private async send<T>(
    c: TuyaCredentials,
    method: string,
    url: string,
    body: unknown,
    accessToken: string | null,
  ): Promise<T | undefined> {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const t = String(Date.now());
    const nonce = randomUUID();
    const stringToSign = [
      method,
      createHash('sha256').update(payload).digest('hex'),
      '',
      sortedUrl(url),
    ].join('\n');
    const sign = createHmac('sha256', c.secret)
      .update(c.clientId + (accessToken ?? '') + t + nonce + stringToSign)
      .digest('hex')
      .toUpperCase();
    const headers: Record<string, string> = {
      client_id: c.clientId,
      sign,
      t,
      nonce,
      sign_method: 'HMAC-SHA256',
    };
    if (accessToken) headers.access_token = accessToken;
    if (payload) headers['Content-Type'] = 'application/json';

    let res: Response;
    try {
      res = await this.fetchImpl(TUYA_REGIONS[c.region] + url, {
        method,
        headers,
        body: payload || undefined,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new TuyaError("Tuya serveriga ulanib bo'lmadi");
    }
    const json = (await res.json().catch(() => null)) as Envelope<T> | null;
    if (!json) throw new TuyaError('Tuya javobi tushunarsiz (HTTP ' + res.status + ')');
    if (!json.success) throw new TuyaError(json.msg || 'Tuya xatosi', json.code);
    return json.result;
  }
}

/** Imzo uchun URL: query kalitlari alifbo tartibida */
function sortedUrl(url: string): string {
  const [path = '', query] = url.split('?');
  if (!query) return path;
  const parts = query.split('&').sort();
  return path + '?' + parts.join('&');
}
