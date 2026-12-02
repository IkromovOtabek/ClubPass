import { getWebApp } from './telegram';

/** API manzili: dev'da Vite proxy (/api → localhost:4000), prod'da VITE_API_URL. */
const API_URL = import.meta.env.VITE_API_URL ?? '/api';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

let devInitData: Promise<string> | undefined;

/** Telegram initData; Telegram'dan tashqarida dev rejimda Vite plagini imzolagan initData. */
async function initData(): Promise<string> {
  const wa = getWebApp();
  if (wa) return wa.initData;
  if (!import.meta.env.DEV) return '';
  devInitData ??= fetch('/__dev/init-data' + location.search).then((r) => (r.ok ? r.text() : ''));
  return devInitData;
}

export function isDevBrowser(): boolean {
  return !getWebApp() && import.meta.env.DEV;
}

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(API_URL + path, {
    method: init.method ?? 'GET',
    headers: {
      authorization: 'tma ' + (await initData()),
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  const data: unknown = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const msg = (data as { message?: unknown } | null)?.message;
    throw new ApiError(res.status, typeof msg === 'string' ? msg : res.statusText);
  }
  return data as T;
}

// ---------------------------------------------------------------- Javob tiplari (pul — tiyin satr)

export interface Me {
  id: string;
  telegramId: string;
  firstName: string | null;
  phone: string | null;
  balance: string;
}

export interface SessionDto {
  id: string;
  status: 'ACTIVE' | 'ENDED' | 'FORCE_ENDED';
  startedAt: string;
  endedAt: string | null;
  paidUntil: string;
  pricePerMinute: string;
  chargedMinutes: number;
  totalCharged: string;
  endReason: string | null;
  /** Paket bilan boshlangan bo'lsa */
  packageName?: string | null;
  pc: { number: number };
  club: { name: string };
}

export interface QrPreview {
  pc: { id: string; number: number; status: string; online: boolean };
  club: { id: string; name: string; address: string | null };
  zone: { id: string; name: string };
  tariff: { id: string; name: string; pricePerHour: string; pricePerMinute: string } | null;
  balance: string;
  minRequired: string;
  /** Hozir boshlash mumkin bo'lgan paketlar */
  packages: { id: string; name: string; price: string; minutes: number; affordable: boolean }[];
  hasActiveSession: boolean;
  canStart: boolean;
}

export interface LedgerEntryDto {
  id: string;
  amount: string;
  type: 'TOPUP' | 'SESSION_CHARGE' | 'REFUND' | 'MANUAL';
  balanceAfter: string;
  createdAt: string;
}

export type OnlineProvider = 'CLICK' | 'PAYME';

export interface PaymentDto {
  id: string;
  provider: OnlineProvider | 'CASH';
  amount: string;
  status: 'PENDING' | 'COMPLETED' | 'CANCELLED' | 'FAILED';
  createdAt: string;
  performedAt: string | null;
}

export interface PaymentOptions {
  providers: OnlineProvider[];
  min: string;
  max: string;
}

export const endpoints = {
  me: () => api<Me>('/me'),
  activeSession: () => api<{ session: SessionDto | null }>('/me/session'),
  history: (limit = 30) => api<SessionDto[]>('/me/sessions?limit=' + limit),
  ledger: (cursor?: string) =>
    api<{ items: LedgerEntryDto[]; nextCursor: string | null }>(
      '/me/wallet/ledger?limit=20' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
    ),
  qrPreview: (token: string) => api<QrPreview>('/sessions/qr/' + encodeURIComponent(token)),
  start: (token: string, packageId?: string) =>
    api<SessionDto>('/sessions/start', {
      method: 'POST',
      body: packageId ? { token, packageId } : { token },
    }),
  end: (id: string) => api<SessionDto>('/sessions/' + id + '/end', { method: 'POST' }),
  paymentOptions: () => api<PaymentOptions>('/me/payments/options'),
  createPayment: (provider: OnlineProvider, amount: string) =>
    api<{ payment: PaymentDto; checkoutUrl: string }>('/me/payments', {
      method: 'POST',
      body: { provider, amount },
    }),
  payment: (id: string) => api<PaymentDto>('/me/payments/' + id),
  submitPhone: (response: string) =>
    api<{ phone: string }>('/me/phone', { method: 'POST', body: { response } }),
};
