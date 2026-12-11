'use client';

import { History } from 'lucide-react';
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { formatDateTime, formatSum, isoDay } from '@/lib/money';
import type { AdminSession, PayMode, SessionStatus } from '@/lib/types';
import { t, tMaybe } from '@/i18n';
import {
  Badge,
  Button,
  Card,
  Empty,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
} from '@/components/ui';

const PAGE = 50;

const statusTone = { ACTIVE: 'blue', ENDED: 'neutral', FORCE_ENDED: 'amber' } as const;

export default function SessionsPage() {
  const { club, base } = useClub();
  const [status, setStatus] = useState<SessionStatus | ''>('');
  const [payMode, setPayMode] = useState<PayMode | ''>('');
  const [from, setFrom] = useState(isoDay(-6));
  const [to, setTo] = useState(isoDay());

  const query = useInfiniteQuery({
    queryKey: clubKey(club.id, 'sessions', { status, payMode, from, to }),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api<AdminSession[]>(base + '/sessions', {
        query: { status, payMode, from, to, limit: PAGE, cursor: pageParam },
      }),
    getNextPageParam: (last) => (last.length === PAGE ? last[last.length - 1]!.id : undefined),
  });
  const rows = query.data?.pages.flat() ?? [];

  return (
    <>
      <PageHeader title={t('sessions.title')} icon={History} />
      <Card className="mb-4 grid grid-cols-2 gap-3 p-4 md:grid-cols-4">
        <Field label={t('common.from')}>
          <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label={t('common.to')}>
          <Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label={t('sessions.col.status')}>
          <Select value={status} onChange={(e) => setStatus(e.target.value as SessionStatus | '')}>
            <option value="">{t('common.all')}</option>
            {(['ACTIVE', 'ENDED', 'FORCE_ENDED'] as const).map((s) => (
              <option key={s} value={s}>
                {t(`sessions.status.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('sessions.col.pay')}>
          <Select value={payMode} onChange={(e) => setPayMode(e.target.value as PayMode | '')}>
            <option value="">{t('common.all')}</option>
            <option value="WALLET">{t('hall.wallet')}</option>
            <option value="CASH">{t('hall.cash')}</option>
          </Select>
        </Field>
      </Card>

      <Card className="overflow-x-auto">
        {query.isPending && <Spinner />}
        {query.isError && (
          <div className="p-4">
            <ErrorBox error={query.error} onRetry={() => void query.refetch()} />
          </div>
        )}
        {query.isSuccess && rows.length === 0 && <Empty>{t('common.empty')}</Empty>}
        {rows.length > 0 && (
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-muted-foreground border-border border-b text-left text-xs">
              <tr>
                <th className="px-4 py-2 font-medium">{t('sessions.col.pc')}</th>
                <th className="px-4 py-2 font-medium">{t('sessions.col.customer')}</th>
                <th className="px-4 py-2 font-medium">{t('sessions.col.pay')}</th>
                <th className="px-4 py-2 font-medium">{t('sessions.col.start')}</th>
                <th className="px-4 py-2 font-medium">{t('sessions.col.end')}</th>
                <th className="px-4 py-2 text-right font-medium">{t('sessions.col.minutes')}</th>
                <th className="px-4 py-2 text-right font-medium">{t('sessions.col.sum')}</th>
                <th className="px-4 py-2 font-medium">{t('sessions.col.status')}</th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {rows.map((s) => (
                <tr key={s.id}>
                  <td className="px-4 py-2 font-medium">#{s.pc.number}</td>
                  <td className="px-4 py-2">
                    {s.user
                      ? (s.user.firstName ?? '') + (s.user.phone ? ' · ' + s.user.phone : '')
                      : t('sessions.cashCustomer', { by: s.openedBy ?? '—' })}
                  </td>
                  <td className="px-4 py-2">
                    {s.isFree
                      ? t('hall.free')
                      : s.payMode === 'CASH'
                        ? t('hall.cash')
                        : t('hall.wallet')}
                  </td>
                  <td className="px-4 py-2">{formatDateTime(s.startedAt)}</td>
                  <td className="px-4 py-2">
                    {formatDateTime(s.endedAt)}
                    {s.endReason && (
                      <div className="text-muted-foreground text-xs">
                        {tMaybe('sessions.reason.' + s.endReason)}
                      </div>
                    )}
                  </td>
                  <td className="tabular px-4 py-2 text-right">{s.chargedMinutes}</td>
                  <td className="tabular px-4 py-2 text-right">{formatSum(s.totalCharged)}</td>
                  <td className="px-4 py-2">
                    <Badge tone={statusTone[s.status]}>{t(`sessions.status.${s.status}`)}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {query.hasNextPage && (
          <div className="flex justify-center p-3">
            <Button
              variant="outline"
              loading={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              {t('common.more')}
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}
