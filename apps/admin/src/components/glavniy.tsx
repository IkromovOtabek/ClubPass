'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CloudUpload, Server } from 'lucide-react';
import { DEFAULT_CLOUD_URL, type CloudLinkStatus, type GlavniyStatus } from '@clubpass/shared';
import { api } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { formatDateTime } from '@/lib/money';
import { t } from '@/i18n';
import { useToast } from '@/components/toast';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Dialog,
  ErrorBox,
  Field,
  Input,
  Spinner,
} from '@/components/ui';

/** QR va hamyon faqat aloqa bor paytda ishlaydi */
export function OnlineBadge({ online }: { online: boolean }) {
  return (
    <Badge tone={online ? 'green' : 'amber'}>
      {t(online ? 'glavniy.online' : 'glavniy.offline')}
    </Badge>
  );
}

/** Bulut paneli: klub qaysi glavniydan boshqarilyapti, bog'lash kodi, uzish */
export function GlavniyCard() {
  const { club, base } = useClub();
  const qc = useQueryClient();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const owner = club.role === 'OWNER';
  const key = clubKey(club.id, 'glavniy');
  const status = useQuery({
    queryKey: key,
    queryFn: () => api<GlavniyStatus>(base + '/glavniy'),
    refetchInterval: 15_000,
  });
  const code = useMutation({
    mutationFn: () =>
      api<{ code: string; expiresAt: string }>(base + '/glavniy/link-code', { method: 'POST' }),
  });
  const unlink = useMutation({
    mutationFn: () => api<GlavniyStatus>(base + '/glavniy', { method: 'DELETE' }),
    onSuccess: async (data) => {
      qc.setQueryData(key, data);
      setConfirm(false);
      toast(t('glavniy.unlinked'));
      await qc.invalidateQueries({ queryKey: ['clubs'] });
    },
  });
  const linked = status.data?.linked;
  // Glavniy ulangan zahoti panel "faqat ko'rish"ga o'tadi, ishlatilgan kod yashiriladi
  const { reset } = code;
  const linkedAt = status.data?.linkedAt;
  useEffect(() => {
    if (!linkedAt) return;
    reset();
    void qc.invalidateQueries({ queryKey: ['clubs'] });
  }, [linkedAt, qc, reset]);

  return (
    <Card>
      <CardHeader title={t('glavniy.title')} icon={Server} tone="violet">
        <p className="text-muted-foreground text-xs">{t('glavniy.hint')}</p>
      </CardHeader>
      <div className="flex flex-col gap-4 px-5 pb-5 text-sm">
        {status.isLoading && <Spinner />}
        {status.error && <ErrorBox error={status.error} onRetry={() => void status.refetch()} />}
        {linked && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Badge tone="green">{t('glavniy.linked')}</Badge>
            <span className="font-semibold">{status.data?.computerName}</span>
            <OnlineBadge online={status.data?.online === true} />
            <span className="text-muted-foreground">
              {status.data?.lastSyncAt
                ? t('glavniy.lastSync', { date: formatDateTime(status.data.lastSyncAt) })
                : t('glavniy.neverSynced')}
            </span>
          </div>
        )}
        {code.data && (
          <div className="border-border rounded-xl border p-4">
            <div className="font-mono text-2xl font-bold tracking-widest select-all">
              {code.data.code}
            </div>
            <p className="text-muted-foreground mt-2 text-xs">{t('glavniy.codeHint')}</p>
          </div>
        )}
        {code.error && <ErrorBox error={code.error} />}
        {owner && status.data && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant={linked ? 'outline' : 'default'}
              loading={code.isPending}
              onClick={() => code.mutate()}
            >
              {t(linked ? 'glavniy.replace' : 'glavniy.getCode')}
            </Button>
            {linked && (
              <Button variant="danger" onClick={() => setConfirm(true)}>
                {t('glavniy.unlink')}
              </Button>
            )}
          </div>
        )}
      </div>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={t('glavniy.unlink')}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirm(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" loading={unlink.isPending} onClick={() => unlink.mutate()}>
              {t('glavniy.unlink')}
            </Button>
          </>
        }
      >
        <p className="text-sm">{t('glavniy.unlinkText')}</p>
        {unlink.error && <ErrorBox error={unlink.error} />}
      </Dialog>
    </Card>
  );
}

/** Bulutda: klub faqat ko'riladi; ma'lumot glavniydan kelgani uchun vaqti-vaqti bilan yangilanadi */
export function GlavniyBanner() {
  const { club } = useClub();
  const qc = useQueryClient();
  const managed = !!club.glavniyLinkedAt;
  useEffect(() => {
    if (!managed) return;
    const timer = setInterval(
      () => void qc.invalidateQueries({ queryKey: clubKey(club.id) }),
      30_000,
    );
    return () => clearInterval(timer);
  }, [managed, club.id, qc]);
  if (!managed) return null;
  return (
    <div className="bg-primary/10 border-primary/20 flex items-center gap-2 border-b px-4 py-2 text-sm lg:px-8">
      <Server className="h-4 w-4 shrink-0" />
      {t('glavniy.banner')}
    </div>
  );
}

/** Glavniydagi forma: bulut manzili va panelda olingan kod */
export function LinkCloudForm({ path, onLinked }: { path: string; onLinked: () => void }) {
  const [url, setUrl] = useState(DEFAULT_CLOUD_URL);
  const [code, setCode] = useState('');
  const link = useMutation({
    mutationFn: () =>
      api<CloudLinkStatus>(path, { method: 'POST', body: { url: url.trim(), code } }),
    onSuccess: onLinked,
  });
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        link.mutate();
      }}
    >
      <Field label={t('cloudLink.code')} hint={t('cloudLink.codeHint')}>
        <Input
          className="font-mono text-lg tracking-widest uppercase"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="XXXXX-XXXXX"
          autoComplete="off"
          spellCheck={false}
          required
        />
      </Field>
      <Field label={t('cloudLink.url')}>
        <Input value={url} onChange={(e) => setUrl(e.target.value)} required />
      </Field>
      {link.error && <ErrorBox error={link.error} />}
      <Button
        type="submit"
        size="lg"
        loading={link.isPending}
        disabled={code.replace(/[\s-]/g, '').length !== 10}
      >
        {t('cloudLink.submit')}
      </Button>
    </form>
  );
}

/** Glavniy paneli: yozuvlar bulutga yetib boryaptimi */
export function CloudLinkCard() {
  const { club, base } = useClub();
  const qc = useQueryClient();
  const toast = useToast();
  const key = clubKey(club.id, 'cloud-link');
  const { data, error } = useQuery({
    queryKey: key,
    queryFn: () => api<CloudLinkStatus>(base + '/cloud-link'),
    refetchInterval: 15_000,
  });
  const state = !data?.linked
    ? 'NONE'
    : data.revoked
      ? 'REVOKED'
      : data.lastError
        ? 'WAITING'
        : 'OK';
  return (
    <Card>
      <CardHeader title={t('cloudLink.title')} icon={CloudUpload} tone="sky">
        <p className="text-muted-foreground text-xs">{t('cloudLink.hint')}</p>
      </CardHeader>
      <div className="flex flex-col gap-4 px-5 pb-5 text-sm">
        {error && <ErrorBox error={error} />}
        {data && (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Badge
                tone={
                  state === 'OK'
                    ? 'green'
                    : state === 'WAITING'
                      ? 'amber'
                      : state === 'REVOKED'
                        ? 'red'
                        : 'neutral'
                }
              >
                {t(`cloudLink.state.${state}`)}
              </Badge>
              {data.linked && !data.revoked && <OnlineBadge online={data.online} />}
              {data.linked && (
                <span className="text-muted-foreground">
                  {data.lastSyncAt
                    ? t('glavniy.lastSync', { date: formatDateTime(data.lastSyncAt) })
                    : t('glavniy.neverSynced')}
                </span>
              )}
              {data.linked && data.pending > 0 && (
                <span>{t('cloudLink.pending', { count: data.pending })}</span>
              )}
            </div>
            {state === 'WAITING' && <p className="text-muted-foreground">{data.lastError}</p>}
            {state === 'NONE' && <p className="text-muted-foreground">{t('cloudLink.noneText')}</p>}
            {state === 'REVOKED' && (
              <>
                <p>{t('cloudLink.revokedText')}</p>
                {club.role === 'OWNER' && (
                  <LinkCloudForm
                    path={base + '/cloud-link'}
                    onLinked={() => {
                      toast(t('cloudLink.done'));
                      void qc.invalidateQueries({ queryKey: key });
                    }}
                  />
                )}
              </>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
