import { t } from '@/i18n';

const TOKEN_KEY = 'clubpass.admin.token';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Server xato kodi (masalan `ACCOUNT_LOCKED`, `TWO_FACTOR_REQUIRED`) */
    readonly code?: string,
  ) {
    super(message);
  }
}

/** Bu yo'llarda 401 — noto'g'ri parol/PIN/kod, sessiya tugashi emas (logout qilinmaydi) */
const CREDENTIAL_PATHS = [
  '/auth/admin/login',
  '/auth/admin/2fa',
  '/admin/me/unlock',
  '/admin/me/pin',
  '/admin/me/password',
  '/admin/me/2fa/',
];

// Token localStorage'da: barcha tablar bo'lishadi va tab yopilgach ham saqlanadi
// (yangi tab ochilganda qayta kirish talab qilinmaydi). JWT muddati tugaguncha amal qiladi.
export function getToken(): string | null {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) return token;
    // eski versiyadan qolgan tab-ichi (sessionStorage) tokenni ko'chirish
    const legacy = sessionStorage.getItem(TOKEN_KEY);
    if (legacy) {
      localStorage.setItem(TOKEN_KEY, legacy);
      sessionStorage.removeItem(TOKEN_KEY);
    }
    return legacy;
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
    // eski joyni ham tozalab qo'yamiz
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // brauzer xotirasi yopiq
  }
}

type Query = Record<string, string | number | undefined | null>;

/** API so'rovi (Next proksisi orqali: /api/* → API). Xato bo'lsa ApiError (server xabari bilan). */
export async function api<T>(
  path: string,
  opts: { method?: string; body?: unknown; query?: Query } = {},
): Promise<T> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  }
  const token = getToken();
  const res = await fetch('/api' + path + (qs.size ? '?' + qs.toString() : ''), {
    method: opts.method ?? 'GET',
    headers: {
      // FormData (fayl yuklash) — brauzer multipart chegarasini o'zi qo'yadi
      ...(opts.body !== undefined &&
        !(opts.body instanceof FormData) && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token }),
    },
    body:
      opts.body === undefined
        ? undefined
        : opts.body instanceof FormData
          ? opts.body
          : JSON.stringify(opts.body),
  });
  if (
    res.status === 401 &&
    token === getToken() &&
    !CREDENTIAL_PATHS.some((p) => path.startsWith(p))
  ) {
    setToken(null);
    window.location.href = '/login';
  }
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = (data as { message?: unknown } | null)?.message;
    const code = (data as { code?: unknown } | null)?.code;
    const text = Array.isArray(msg)
      ? msg.join('; ')
      : typeof msg === 'string'
        ? msg
        : res.statusText;
    throw new ApiError(res.status, text || 'Xatolik', typeof code === 'string' ? code : undefined);
  }
  return data as T;
}

export function errorText(err: unknown): string {
  if (err instanceof ApiError && err.code === 'WAKE_NO_RELAY') return t('desktop.noRelay');
  if (err instanceof ApiError && err.code === 'WAKE_DESKTOP_FAILED') return t('desktop.failed');
  return err instanceof Error ? err.message : String(err);
}
