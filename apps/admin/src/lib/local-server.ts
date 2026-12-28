import { useQuery } from '@tanstack/react-query';
import type { LocalServerStatus } from '@clubpass/shared';
import { api } from './api';
import { WS_URL } from './realtime';

export const LOCAL_STATUS_KEY = ['local', 'status'];

/** Server rejimi: internetsiz klubda bulutga bog'liq bo'limlar yashiriladi */
export function useLocalServer() {
  return useQuery({
    queryKey: LOCAL_STATUS_KEY,
    queryFn: () => api<LocalServerStatus>('/local/status'),
    staleTime: 300_000,
  });
}

export function useOffline(): boolean {
  return useLocalServer().data?.offline === true;
}

/** Mijoz hamyoni bilan ishlash mumkinmi: bulutda yoki bulutga bog'langan glavniyda */
export function useHasWallets(): boolean {
  const { data } = useLocalServer();
  return data?.offline !== true || data.cloudLinked;
}

/** Agentlar ulanadigan API manzili: lokal serverda — uning klub tarmog'idagi manzili */
export function useAgentServerUrl(): string {
  return (useLocalServer().data?.agentUrl ?? WS_URL).replace(/\/+$/, '');
}
