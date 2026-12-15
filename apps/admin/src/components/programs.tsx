'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AppWindow, Ban, Camera, MonitorPlay, RefreshCw, Trash2, X } from 'lucide-react';
import { api, errorText } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { formatDateTime, formatMinutes } from '@/lib/money';
import { useClubMutation } from '@/lib/queries';
import { t } from '@/i18n';
import { Button, Card, CardHeader, Dialog, Empty, ErrorBox, Input, Spinner } from '@/components/ui';

interface BlockedApp {
  id: string;
  exe: string;
  note: string | null;
}

/** Sozlamalar: taqiqlangan dasturlar (agent foydalanuvchi sessiyasida darhol yopadi). */
export function BlockedAppsCard() {
  const { club, base, isManager } = useClub();
  const [exe, setExe] = useState('');
  const list = useQuery({
    queryKey: clubKey(club.id, 'blockedApps'),
    queryFn: () => api<BlockedApp[]>(base + '/blocked-apps'),
  });
  const add = useClubMutation<void>(() => ({ path: '/blocked-apps', body: { exe: exe.trim() } }), {
    invalidate: ['blockedApps'],
    success: t('common.saved'),
    onSuccess: () => setExe(''),
  });
  const remove = useClubMutation<BlockedApp>(
    (a) => ({ path: '/blocked-apps/' + a.id, method: 'DELETE' }),
    { invalidate: ['blockedApps'] },
  );
  const valid = /^[\w .+\-()]{1,64}$/.test(exe.trim());

  return (
    <Card>
      <CardHeader title={t('programs.blockedTitle')} icon={Ban} tone="danger">
        <p className="text-muted-foreground text-xs">{t('programs.blockedHint')}</p>
      </CardHeader>
      <div className="flex flex-col gap-3 px-5 pb-4">
        {isManager && (
          <form
            className="flex gap-2"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (valid) add.mutate();
            }}
          >
            <Input
              placeholder="cheatengine.exe"
              value={exe}
              maxLength={64}
              onChange={(e) => setExe(e.target.value)}
            />
            <Button type="submit" disabled={!valid} loading={add.isPending}>
              {t('common.add')}
            </Button>
          </form>
        )}
        {list.isPending && <Spinner />}
        {list.isError && <ErrorBox error={list.error} />}
        {list.data?.length === 0 && <Empty>{t('common.empty')}</Empty>}
        <ul className="flex flex-wrap gap-2">
          {list.data?.map((a) => (
            <li
              key={a.id}
              className="bg-danger/10 text-danger flex items-center gap-1.5 rounded-full py-1 pr-1 pl-3 font-mono text-xs font-semibold"
            >
              {a.exe}
              {isManager && (
                <button
                  type="button"
                  aria-label={t('common.delete')}
                  className="hover:bg-danger/15 rounded-full p-0.5"
                  onClick={() => remove.mutate(a)}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

/** Zal: kompyuterda hozir ishlayotgan dasturlar va ularni yopish (egasi/administrator). */
export function PcAppsDialog({
  pcId,
  n,
  onClose,
}: {
  pcId: string;
  n: number;
  onClose: () => void;
}) {
  const { club, base } = useClub();
  const live = useQuery({
    queryKey: clubKey(club.id, 'pcApps', pcId),
    queryFn: () => api<{ apps: string[]; at: string | null; online?: boolean }>(base + '/pcs/' + pcId + '/apps'),
    refetchInterval: 30_000,
  });
  const kill = useClubMutation<string, { sent: boolean }>(
    (exe) => ({ path: `/pcs/${pcId}/kill-process`, body: { exe } }),
    { success: (r) => (r.sent ? t('programs.killSent') : t('programs.offline')) },
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('programs.pcTitle', { n })}
      footer={
        <>
          <Button variant="orange" loading={live.isFetching} onClick={() => void live.refetch()}>
            <RefreshCw className="h-4 w-4" />
            {t('programs.refresh')}
          </Button>
          <Button variant="outline" onClick={onClose}>
            {t('common.close')}
          </Button>
        </>
      }
    >
      {live.isPending && <Spinner />}
      {live.isError && <ErrorBox error={live.error} />}
      {live.data && (
        <>
          {live.data.online === false && (
            <div className="border-warning/40 bg-warning/10 text-warning-foreground mb-2 rounded-lg border px-3 py-2 text-sm">
              {t('programs.pcOffline')}
            </div>
          )}
          <p className="text-muted-foreground mb-2 text-xs">
            {live.data.at
              ? t('programs.updatedAt', { t: formatDateTime(live.data.at) })
              : t('programs.noData')}
          </p>
          {live.data.apps.length === 0 ? (
            <Empty>{t('programs.none')}</Empty>
          ) : (
            <ul className="divide-border divide-y text-sm">
              {live.data.apps.map((exe) => (
                <li key={exe} className="flex items-center justify-between gap-2 py-1.5">
                  <span className="flex items-center gap-2 font-mono">
                    <AppWindow className="text-muted-foreground h-4 w-4" />
                    {exe}
                  </span>
                  <Button
                    size="sm"
                    variant="red"
                    className="text-danger"
                    disabled={kill.isPending}
                    onClick={() => kill.mutate(exe)}
                  >
                    <Trash2 className="h-4 w-4" />
                    {t('programs.kill')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Dialog>
  );
}

/** Hisobotlar: eng ko'p o'ynalgan dasturlar (sessiya vaqtida). */
export function TopAppsCard({ from, to }: { from: string; to: string }) {
  const { club, base } = useClub();
  const top = useQuery({
    queryKey: clubKey(club.id, 'topApps', from, to),
    queryFn: () =>
      api<{ exe: string; minutes: number; pcs: number }[]>(base + '/reports/apps', {
        query: { from, to },
      }),
    enabled: from <= to,
  });
  const max = top.data?.[0]?.minutes ?? 0;
  return (
    <Card className="h-full">
      <CardHeader title={t('programs.topTitle')} icon={AppWindow} tone="sky">
        <p className="text-muted-foreground text-xs">{t('programs.topHint')}</p>
      </CardHeader>
      <div className="px-5 pb-4">
        {top.isPending && <Spinner />}
        {top.isError && <ErrorBox error={top.error} />}
        {top.data?.length === 0 && <Empty>{t('common.empty')}</Empty>}
        <ul className="flex flex-col gap-2 text-sm">
          {top.data?.map((a) => (
            <li key={a.exe}>
              <div className="flex justify-between gap-2">
                <span className="truncate font-mono">{a.exe}</span>
                <span className="tabular text-muted-foreground shrink-0">
                  {formatMinutes(a.minutes)} · {t('programs.pcs', { n: a.pcs })}
                </span>
              </div>
              <div className="bg-muted mt-1 h-1.5 rounded">
                <div
                  className="bg-primary h-1.5 rounded"
                  style={{ width: (max ? (a.minutes * 100) / max : 0) + '%' }}
                />
              </div>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

/** Zal: kompyuter ekrani rasmi (egasi/administrator). Rasm saqlanmaydi, so'rov audit'ga yoziladi. */
export function ScreenshotDialog({
  pcId,
  n,
  onClose,
  onRemote,
}: {
  pcId: string;
  n: number;
  onClose: () => void;
  /** Jonli ko'rish va boshqarishga o'tish */
  onRemote?: () => void;
}) {
  const { base } = useClub();
  const shot = useMutation({
    mutationFn: () =>
      api<{
        image: string;
        width: number | null;
        height: number | null;
        method: 'gpu' | 'gdi' | null;
        note: string | null;
        takenAt: string;
      }>(
        base + '/pcs/' + pcId + '/screenshot',
        { method: 'POST' },
      ),
  });
  // Oyna ochilganda bir marta so'raladi (mutate barqaror funksiya)
  const { mutate } = shot;
  useEffect(() => mutate(), [mutate]);
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('screenshot.title', { n })}
      className="max-w-4xl"
      footer={
        <>
          <Button variant="blue" loading={shot.isPending} onClick={() => shot.mutate()}>
            <Camera className="h-4 w-4" />
            {t('screenshot.again')}
          </Button>
          {onRemote && (
            <Button variant="blue" onClick={onRemote}>
              <MonitorPlay className="h-4 w-4" />
              {t('screenshot.remote')}
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            {t('common.close')}
          </Button>
        </>
      }
    >
      <p className="text-muted-foreground mb-2 text-xs">{t('screenshot.privacy')}</p>
      {shot.isPending && <Spinner />}
      {shot.isError && <p className="text-danger text-sm">{errorText(shot.error)}</p>}
      {shot.data && !shot.isPending && (
        <figure>
          {/* data: URL — optimizatsiya kerak emas */}
          <img
            src={shot.data.image}
            alt={t('screenshot.title', { n })}
            className="w-full rounded-md border"
          />
          <figcaption className="text-muted-foreground mt-1 text-xs">
            {formatDateTime(shot.data.takenAt)}
            {shot.data.width && shot.data.height
              ? ' · ' + shot.data.width + '×' + shot.data.height
              : ''}
          </figcaption>
          {shot.data.method === 'gdi' && (
            <p className="text-warning mt-1 text-xs" title={shot.data.note ?? undefined}>
              {t('screenshot.gdiHint')}
            </p>
          )}
        </figure>
      )}
    </Dialog>
  );
}
