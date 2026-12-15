'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ChevronDown, Search, ShieldAlert } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import type { PlatformAuditPage, PlatformClub } from '@/lib/types';
import { t } from '@/i18n';
import { Badge, Button, Card, Empty, ErrorBox, Input, Select, Spinner } from '@/components/ui';
import { formatDateTime } from '../format';

type Scope = '' | 'platform' | 'suspicious';

export default function PlatformAuditPage() {
  return (
    <Suspense fallback={<Spinner className="h-60" />}>
      <AuditView />
    </Suspense>
  );
}

function AuditView() {
  const params = useSearchParams();
  const [clubId, setClubId] = useState(params.get('clubId') ?? '');
  const [scope, setScope] = useState<Scope>('');
  const [action, setAction] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const clubs = useQuery({
    queryKey: ['platform', 'clubs', '', ''],
    queryFn: () => api<PlatformClub[]>('/platform/clubs'),
  });
  const prefix = action.trim() || (scope === 'platform' ? 'platform.' : '');
  const audit = useInfiniteQuery({
    queryKey: ['platform', 'audit', clubId, scope, prefix],
    queryFn: ({ pageParam }) =>
      api<PlatformAuditPage>('/platform/audit', {
        query: {
          clubId,
          action: prefix,
          suspicious: scope === 'suspicious' ? 'true' : '',
          cursor: pageParam ?? '',
        },
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });

  const items = audit.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-extrabold">{t('platform.nav.audit')}</h1>
        <p className="text-muted-foreground mt-1 text-sm">{t('platform.auditPage.subtitle')}</p>
      </div>
      <Card className="overflow-hidden">
        <div className="border-border flex flex-wrap items-center gap-3 border-b p-4">
          <div className="relative w-full max-w-xs">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <Input
              className="pl-9"
              placeholder={t('platform.auditPage.action')}
              value={action}
              onChange={(e) => setAction(e.target.value)}
            />
          </div>
          <Select className="w-56" value={clubId} onChange={(e) => setClubId(e.target.value)}>
            <option value="">{t('platform.allClubs')}</option>
            {clubs.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <div className="flex flex-wrap gap-1.5">
            {(['', 'platform', 'suspicious'] as const).map((s) => (
              <button
                key={s || 'all'}
                type="button"
                onClick={() => setScope(s)}
                className={cn(
                  'rounded-full px-3 py-1 text-xs font-semibold transition-colors',
                  scope === s
                    ? 'bg-primary text-white'
                    : 'bg-muted text-muted-foreground hover:text-foreground',
                )}
              >
                {s ? t(`platform.auditPage.${s}`) : t('common.all')}
              </button>
            ))}
          </div>
        </div>
        {audit.isPending ? (
          <Spinner className="h-40" />
        ) : audit.isError ? (
          <div className="p-4">
            <ErrorBox error={audit.error} onRetry={() => void audit.refetch()} />
          </div>
        ) : items.length === 0 ? (
          <Empty>{t('common.empty')}</Empty>
        ) : (
          <ul className="divide-border divide-y">
            {items.map((a) => (
              <li key={a.seq}>
                <button
                  type="button"
                  onClick={() => setOpen(open === a.seq ? null : a.seq)}
                  className="hover:bg-muted/30 flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5 text-left text-sm"
                >
                  <span className="tabular text-muted-foreground w-32 shrink-0 text-xs">
                    {formatDateTime(a.createdAt)}
                  </span>
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    {a.suspicious && <ShieldAlert className="text-danger h-4 w-4 shrink-0" />}
                    <span className="truncate font-mono text-xs font-semibold">{a.action}</span>
                    {a.actor?.isSuperAdmin && <Badge tone="blue">{t('nav.platform')}</Badge>}
                  </span>
                  <span className="text-muted-foreground w-40 truncate text-xs">
                    {a.actor ? (a.actor.firstName ?? a.actor.login) : '—'}
                  </span>
                  <span className="w-44 truncate text-xs">
                    {a.club ? (
                      <Link
                        href={'/platform/clubs/' + a.club.id}
                        onClick={(e) => e.stopPropagation()}
                        className="hover:text-primary hover:underline"
                      >
                        {a.club.name}
                      </Link>
                    ) : (
                      '—'
                    )}
                  </span>
                  <ChevronDown
                    className={cn(
                      'text-muted-foreground h-4 w-4 transition-transform',
                      open === a.seq && 'rotate-180',
                    )}
                  />
                </button>
                {open === a.seq && (
                  <div className="bg-muted/30 px-5 pb-3 text-xs">
                    {a.reason && (
                      <p className="pt-2">
                        <b>{t('platform.sec.reason')}:</b> {a.reason}
                      </p>
                    )}
                    <p className="text-muted-foreground pt-1">
                      {a.targetType && `${a.targetType}: ${a.targetId ?? '—'} · `}IP: {a.ip ?? '—'}{' '}
                      · #{a.seq}
                    </p>
                    {a.data != null && (
                      <pre className="bg-card border-border mt-2 max-h-64 overflow-auto rounded-lg border p-3 font-mono text-[11px]">
                        {JSON.stringify(a.data, null, 2)}
                      </pre>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {audit.hasNextPage && (
          <div className="border-border border-t p-3 text-center">
            <Button
              variant="ghost"
              loading={audit.isFetchingNextPage}
              onClick={() => void audit.fetchNextPage()}
            >
              {t('platform.loadMore')}
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
