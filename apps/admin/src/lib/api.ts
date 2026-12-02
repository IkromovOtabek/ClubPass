const TOKEN_KEY = 'clubpass.admin.token';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// Token sessionStorage'da: har tab o'z sessiyasiga ega (yangi tab — qaytadan login),
// sahifa yangilanganda esa saqlanib qoladi.
export function getToken(): string | null {
  try {
    // eski versiyadan qolgan umumiy (barcha tablarga ko'rinadigan) tokenni tozalash
    localStorage.removeItem(TOKEN_KEY);
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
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
  if (res.status === 401 && path !== '/auth/admin/login') {
    setToken(null);
    window.location.href = '/login';
  }
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = (data as { message?: unknown } | null)?.message;
    const text = Array.isArray(msg)
      ? msg.join('; ')
      : typeof msg === 'string'
        ? msg
        : res.statusText;
    throw new ApiError(res.status, text || 'Xatolik');
  }
  return data as T;
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
