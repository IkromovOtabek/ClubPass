'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/toast';
import { api, errorText } from './api';
import { clubKey, useClub } from './club';
import type {
  AdminSession,
  AgentDownloadInfo,
  Booking,
  Enrollment,
  EnrollToken,
  LanDevice,
  Game,
  MenuCategory,
  OrderView,
  Package,
  Pc,
  Shift,
  Tariff,
  Zone,
} from './types';

export function usePcs() {
  const { club, base } = useClub();
  return useQuery({ queryKey: clubKey(club.id, 'pcs'), queryFn: () => api<Pc[]>(base + '/pcs') });
}

export function useZones() {
  const { club, base } = useClub();
  return useQuery({
    queryKey: clubKey(club.id, 'zones'),
    queryFn: () => api<Zone[]>(base + '/zones'),
  });
}

export function useTariffs() {
  const { club, base } = useClub();
  return useQuery({
    queryKey: clubKey(club.id, 'tariffs'),
    queryFn: () => api<Tariff[]>(base + '/tariffs'),
  });
}

/** Bronlar: `date` (klub kuni) yoki — berilmasa — yaqin 24 soatdagi kutilayotganlar */
export function useBookings(date?: string) {
  const { club, base } = useClub();
  return useQuery({
    queryKey: clubKey(club.id, 'bookings', date ?? 'upcoming'),
    queryFn: () => api<Booking[]>(base + '/bookings', { query: { date } }),
    refetchInterval: 30_000,
  });
}

export function usePackages() {
  const { club, base } = useClub();
  return useQuery({
    queryKey: clubKey(club.id, 'packages'),
    queryFn: () => api<Package[]>(base + '/packages'),
  });
}

export function useActiveSessions() {
  const { club, base } = useClub();
  return useQuery({
    queryKey: clubKey(club.id, 'activeSessions'),
    queryFn: () =>
      api<AdminSession[]>(base + '/sessions', { query: { status: 'ACTIVE', limit: 100 } }),
    // Summa har daqiqada o'zgaradi (sessiya hodisasi ham yangilaydi)
    refetchInterval: 30_000,
  });
}

export function useShift() {
  const { club, base } = useClub();
  return useQuery({
    queryKey: clubKey(club.id, 'shift', 'current'),
    queryFn: () => api<Shift | null>(base + '/shifts/current'),
  });
}

export function useOrders(status?: OrderView['status']) {
  const { club, base } = useClub();
  return useQuery({
    queryKey: clubKey(club.id, 'orders', status ?? 'all'),
    queryFn: () => api<OrderView[]>(base + '/orders', { query: { status, limit: 100 } }),
  });
}

/** Kompyuter qo'shish: ulanish so'rovlari (WS `pc.enrollment` yangilaydi) */
export function useEnrollments() {
  const { club, base } = useClub();
  return useQuery({
    queryKey: clubKey(club.id, 'enrollments'),
    queryFn: () => api<Enrollment[]>(base + '/enrollments'),
    refetchInterval: 30_000,
  });
}

export function useEnrollTokens() {
  const { club, base } = useClub();
  return useQuery({
    queryKey: clubKey(club.id, 'enrollTokens'),
    queryFn: () => api<EnrollToken[]>(base + '/enroll-tokens'),
  });
}

/** Agent arxivi serverda bormi (klubga bog'liq emas) */
export function useAgentDownload() {
  return useQuery({
    queryKey: ['agentDownload'],
    queryFn: () => api<AgentDownloadInfo>('/app/agent'),
    staleTime: 5 * 60_000,
  });
}

export function useLanDevices() {
  const { club, base } = useClub();
  return useQuery({
    queryKey: clubKey(club.id, 'lan'),
    queryFn: () => api<LanDevice[]>(base + '/lan/devices'),
  });
}

export function useGames() {
  const { club, base } = useClub();
  return useQuery({
    queryKey: clubKey(club.id, 'games'),
    queryFn: () => api<Game[]>(base + '/games'),
  });
}

export function useMenu() {
  const { club, base } = useClub();
  return useQuery({
    queryKey: clubKey(club.id, 'menu'),
    queryFn: () => api<MenuCategory[]>(base + '/menu'),
  });
}

/**
 * Klub API'siga yozuvchi so'rov: xatoda toast, muvaffaqiyatda berilgan kalitlar yangilanadi.
 * `path` klub bazasiga nisbatan ("/pcs/<id>/command").
 */
export function useClubMutation<TVars, TResult = unknown>(
  fn: (vars: TVars) => { path: string; method?: string; body?: unknown },
  opts: {
    invalidate?: string[];
    success?: string | ((r: TResult, v: TVars) => string | null);
    onSuccess?: (r: TResult, v: TVars) => void;
    onError?: (err: unknown, v: TVars) => void;
  } = {},
) {
  const { club, base } = useClub();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (vars: TVars) => {
      const req = fn(vars);
      return api<TResult>(base + req.path, { method: req.method ?? 'POST', body: req.body });
    },
    onSuccess: (r, v) => {
      for (const k of opts.invalidate ?? []) {
        void qc.invalidateQueries({ queryKey: clubKey(club.id, k) });
      }
      const msg = typeof opts.success === 'function' ? opts.success(r, v) : opts.success;
      if (msg) toast(msg);
      opts.onSuccess?.(r, v);
    },
    onError: (err, v) => {
      toast(errorText(err), 'error');
      opts.onError?.(err, v);
    },
  });
}
