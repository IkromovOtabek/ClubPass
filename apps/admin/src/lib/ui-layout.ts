'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { PageLayout, UiLayout } from '@clubpass/shared';
import { api } from './api';

const KEY = ['uiLayout'] as const;

/** Xodimning shaxsiy joylashuvi (barcha sahifalar) — serverda, qurilmalar orasida bir xil */
export function useUiLayout() {
  return useQuery({
    queryKey: KEY,
    queryFn: () => api<UiLayout>('/admin/me/ui-layout'),
    staleTime: Infinity,
  });
}

/** Bitta sahifa joylashuvini saqlash (optimistik) */
export function useSavePageLayout(page: string) {
  const qc = useQueryClient();
  return (layout: PageLayout | null) => {
    const prev = qc.getQueryData<UiLayout>(KEY) ?? {};
    const next: UiLayout = { ...prev };
    if (layout) next[page] = layout;
    else delete next[page];
    qc.setQueryData(KEY, next);
    void api<UiLayout>('/admin/me/ui-layout', { method: 'PUT', body: next }).catch(() =>
      qc.setQueryData(KEY, prev),
    );
  };
}
