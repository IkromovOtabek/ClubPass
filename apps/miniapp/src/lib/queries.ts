import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { endpoints } from './api';

export const qk = {
  me: ['me'] as const,
  session: ['me', 'session'] as const,
  history: ['me', 'sessions'] as const,
  orders: ['me', 'orders'] as const,
  ledger: ['me', 'ledger'] as const,
  paymentOptions: ['me', 'payments', 'options'] as const,
  bookings: ['me', 'bookings'] as const,
};

export function useMyBookings() {
  return useQuery({
    queryKey: qk.bookings,
    queryFn: endpoints.myBookings,
    refetchInterval: 30_000,
  });
}

export function useMe() {
  return useQuery({ queryKey: qk.me, queryFn: endpoints.me, refetchInterval: 10_000 });
}

/** Faol sessiya: billing serverda, shuning uchun holat tez-tez yangilanadi. */
export function useActiveSession() {
  return useQuery({
    queryKey: qk.session,
    queryFn: endpoints.activeSession,
    refetchInterval: 5_000,
  });
}

/** Har soniyada yangilanadigan joriy vaqt (taymer uchun). */
export function useNow(active = true): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}
