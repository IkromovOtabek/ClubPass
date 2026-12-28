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
  /** Bonus (keshbek, promo, sovg'a) — avval shu sarflanadi */
  bonusBalance: string;
  /** O'yin uchun ushlab turilgan, hali sarflanmagan pul */
  held: string;
  birthDate: string | null;
}

/** «Buyurtmalarim»: bar buyurtmasi (mijoz o'zi yoki xodim yozgan) */
export interface MyOrderDto {
  id: string;
  clubName: string;
  pcNumber: number;
  status: 'NEW' | 'ACCEPTED' | 'DELIVERED' | 'CANCELLED';
  payMethod: 'WALLET' | 'CASH';
  total: string;
  paid: boolean;
  note: string | null;
  byStaff: boolean;
  items: { name: string; price: string; qty: number }[];
  createdAt: string;
}

export interface SessionDto {
  id: string;
  status: 'ACTIVE' | 'ENDED' | 'FORCE_ENDED';
  startedAt: string;
  endedAt: string | null;
  pausedAt?: string | null;
  pausedMs?: number;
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
  club: { id: string; name: string; address: string | null; timezone: string };
  zone: { id: string; name: string };
  tariff: { id: string; name: string; pricePerHour: string; pricePerMinute: string } | null;
  balance: string;
  minRequired: string;
  /** Hozir boshlash mumkin bo'lgan paketlar */
  packages: { id: string; name: string; price: string; minutes: number; affordable: boolean }[];
  hasActiveSession: boolean;
  /** PC boshqa mijozga band qilingan */
  reservedUntil: string | null;
  /** O'z broni — depozit sessiya boshlanganda qaytadi */
  myBooking: { id: string; deposit: string } | null;
  /** Yaqin 3 soatdagi bron (sessiya shu vaqtgacha) */
  nextBookingAt: string | null;
  canStart: boolean;
}

export interface LedgerEntryDto {
  id: string;
  amount: string;
  type: string;
  account: 'MAIN' | 'BONUS';
  balanceAfter: string;
  createdAt: string;
}

export interface WalletClub {
  id: string;
  name: string;
  address: string | null;
  allowed: boolean;
  available: boolean;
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

export interface BookingClub {
  id: string;
  name: string;
  address: string | null;
  timezone: string;
  bookingDepositMinutes: number;
  zones: { id: string; name: string; pcCount: number; pricePerHour: string | null }[];
}

export interface BookingDto {
  id: string;
  status: 'BOOKED' | 'STARTED' | 'CANCELLED' | 'NO_SHOW';
  startsAt: string;
  endsAt: string;
  deposit: string;
  pc: { number: number; zone: { name: string } };
  club: { name: string; address: string | null; timezone: string };
}

export interface BookingSlot {
  clubId: string;
  zoneId: string;
  startsAt: string;
  durationMin: number;
}

export interface NewsDto {
  id: string;
  clubId: string;
  clubName: string;
  title: string;
  body: string;
  imageUrl: string | null;
  pinned: boolean;
  publishedAt: string;
}

export interface ChatMessageDto {
  id: string;
  sender: 'CUSTOMER' | 'STAFF';
  body: string;
  isCall: boolean;
  createdAt: string;
}

export interface ChatThreadDto {
  clubId: string;
  clubName: string;
  unread: number;
  lastMessageAt: string;
  last: ChatMessageDto | null;
}

export const endpoints = {
  me: () => api<Me>('/me'),
  activeSession: () => api<{ session: SessionDto | null }>('/me/session'),
  history: (limit = 30) => api<SessionDto[]>('/me/sessions?limit=' + limit),
  myOrders: (limit = 30) => api<MyOrderDto[]>('/me/orders?limit=' + limit),
  ledger: (cursor?: string) =>
    api<{ items: LedgerEntryDto[]; nextCursor: string | null }>(
      '/me/wallet/ledger?limit=20' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
    ),
  walletClubs: () => api<WalletClub[]>('/me/wallet/clubs'),
  setWalletClub: (clubId: string, allowed: boolean) =>
    api<void>('/me/wallet/clubs/' + clubId, { method: allowed ? 'PUT' : 'DELETE' }),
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
  news: () => api<NewsDto[]>('/me/news'),
  chats: () => api<ChatThreadDto[]>('/me/chats'),
  chatMessages: (clubId: string) => api<ChatMessageDto[]>('/me/chats/' + clubId + '/messages'),
  chatSend: (clubId: string, body: string) =>
    api<ChatMessageDto>('/me/chats/' + clubId + '/messages', { method: 'POST', body: { body } }),
  bookingClubs: () => api<BookingClub[]>('/me/bookings/clubs'),
  bookingAvailability: (q: BookingSlot) =>
    api<{ available: boolean; freePcs: number; deposit: string }>(
      '/me/bookings/availability?' +
        new URLSearchParams({ ...q, durationMin: String(q.durationMin) }).toString(),
    ),
  createBooking: (q: BookingSlot) => api<BookingDto>('/me/bookings', { method: 'POST', body: q }),
  myBookings: () => api<BookingDto[]>('/me/bookings'),
  cancelBooking: (id: string) =>
    api<BookingDto>('/me/bookings/' + id + '/cancel', { method: 'POST' }),
  redeemPromo: (code: string) =>
    api<{ amount: string; bonusBalance: string; clubName: string }>('/me/promo', {
      method: 'POST',
      body: { code },
    }),
  setBirthDate: (birthDate: string) =>
    api<{ birthDate: string }>('/me/birth-date', { method: 'PUT', body: { birthDate } }),
  submitPhone: (response: string) =>
    api<{ phone: string }>('/me/phone', { method: 'POST', body: { response } }),
};
