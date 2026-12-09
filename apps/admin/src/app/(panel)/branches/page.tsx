'use client';

import { useState, type FormEvent } from 'react';
import { Activity, Building2, Monitor, Plus, TrendingUp } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '@/lib/api';
import { accessTone } from '@/lib/access';
import { useClub } from '@/lib/club';
import { formatSum } from '@/lib/money';
import type { BranchOverview, Club } from '@/lib/types';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import { useToast } from '@/components/toast';
import {
  Badge,
  Button,
  Card,
  Dialog,
  Empty,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  Spinner,
  StatCard,
} from '@/components/ui';

export default function BranchesPage() {
  const { club, clubs, setClubId } = useClub();
  const isOwner = clubs.some((c) => c.role === 'OWNER');
  const [adding, setAdding] = useState(false);
  const overview = useQuery({
    queryKey: ['clubs', 'overview'],
    queryFn: () => api<BranchOverview[]>('/clubs/overview'),
    refetchInterval: 30_000,
  });

  const rows = overview.data ?? [];
  const total = rows.reduce((s, r) => s + BigInt(r.today.revenue), 0n);
  const playing = rows.reduce((s, r) => s + r.today.pcs.inUse, 0);
  const sessions = rows.reduce((s, r) => s + r.today.sessions, 0);

  return (
    <div>
      <PageHeader
        title={t('branches.title')}
        icon={Building2}
        actions={
          isOwner && (
            <Button onClick={() => setAdding(true)} variant="emerald">
              <Plus className="h-4 w-4" />
              {t('branches.add')}
            </Button>
          )
        }
      />
      <p className="text-muted-foreground -mt-4 mb-6 text-sm">{t('branches.subtitle')}</p>

      {overview.isPending ? (
        <Spinner className="h-40" />
      ) : overview.isError ? (
        <ErrorBox error={overview.error} onRetry={() => void overview.refetch()} />
      ) : rows.length === 0 ? (
        <Empty>{t('common.empty')}</Empty>
      ) : (
        <>
          <div className="mb-6 grid gap-4 sm:grid-cols-3">
            <StatCard
              icon={TrendingUp}
              tone="success"
              label={t('branches.total')}
              value={formatSum(total)}
            />
            <StatCard icon={Activity} tone="primary" label={t('branches.active')} value={playing} />
            <StatCard
              icon={Monitor}
              tone="violet"
              label={t('branches.sessionsToday')}
              value={sessions}
            />
          </div>
          <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {rows.map((b) => (
              <Card
                key={b.id}
                className={cn(
                  'flex flex-col gap-4 p-5',
                  b.id === club.id && 'ring-primary/40 ring-2',
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate text-lg font-bold">{b.name}</div>
                    <div className="text-muted-foreground truncate text-sm">{b.address ?? '—'}</div>
                  </div>
                  <Badge tone={accessTone[b.accessState]}>{t(`access.${b.accessState}`)}</Badge>
                </div>
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-muted-foreground text-xs">{t('branches.revenueToday')}</dt>
                    <dd className="tabular text-base font-bold">{formatSum(b.today.revenue)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground text-xs">{t('branches.sessionsToday')}</dt>
                    <dd className="tabular text-base font-bold">{b.today.sessions}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-muted-foreground text-xs">{t('branches.pcs')}</dt>
                    <dd className="tabular font-medium">
                      {t('branches.pcsValue', {
                        inUse: b.today.pcs.inUse,
                        online: b.today.pcs.online,
                        total: b.today.pcs.total,
                      })}
                    </dd>
                  </div>
                </dl>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground text-xs">{t(`role.${b.role}`)}</span>
                  {b.id !== club.id && (
                    <Button size="sm" variant="outline" onClick={() => setClubId(b.id)}>
                      {t('branches.open')}
                    </Button>
                  )}
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
      <AddBranchDialog open={adding} onClose={() => setAdding(false)} onCreated={setClubId} />
    </div>
  );
}

function AddBranchDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const create = useMutation({
    mutationFn: () =>
      api<Club>('/clubs', {
        method: 'POST',
        body: { name: name.trim(), ...(address.trim() && { address: address.trim() }) },
      }),
    onSuccess: async (c) => {
      await qc.invalidateQueries({ queryKey: ['clubs'] });
      toast(t('branches.created'));
      setName('');
      setAddress('');
      onClose();
      onCreated(c.id);
    },
    onError: (err) => toast(errorText(err), 'error'),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('branches.add')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="add-branch" loading={create.isPending}>
            {t('common.add')}
          </Button>
        </>
      }
    >
      <form id="add-branch" onSubmit={submit} className="flex flex-col gap-4">
        <Field label={t('register.clubName')}>
          <Input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />
        </Field>
        <Field label={t('register.address')}>
          <Input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={255} />
        </Field>
      </form>
    </Dialog>
  );
}
