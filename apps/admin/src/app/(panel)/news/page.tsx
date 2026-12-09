'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Megaphone, Pencil, Pin, Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { formatDateTime } from '@/lib/money';
import { useClubMutation } from '@/lib/queries';
import { clubDay, zonedToIso } from '@/lib/time';
import type { ClubNews } from '@/lib/types';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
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
  Switch,
} from '@/components/ui';

/** Klub yangiliklari: Mini App'da (mijoz o'ynagan klublar) va kompyuter qulf ekranida ko'rinadi. */
export default function NewsPage() {
  const { club, base, isManager } = useClub();
  const [edit, setEdit] = useState<ClubNews | 'new' | null>(null);
  const [remove, setRemove] = useState<ClubNews | null>(null);
  const [now] = useState(() => Date.now());
  const news = useQuery({
    queryKey: clubKey(club.id, 'news'),
    queryFn: () => api<ClubNews[]>(base + '/news'),
  });
  const del = useClubMutation<ClubNews>((n) => ({ path: `/news/${n.id}`, method: 'DELETE' }), {
    invalidate: ['news'],
    success: t('common.saved'),
    onSuccess: () => setRemove(null),
  });

  return (
    <>
      <PageHeader
        title={t('news.title')}
        icon={Megaphone}
        actions={
          isManager && (
            <Button onClick={() => setEdit('new')}>
              <Plus className="h-4 w-4" />
              {t('news.add')}
            </Button>
          )
        }
      />
      <p className="text-muted-foreground -mt-4 mb-6 text-sm">{t('news.subtitle')}</p>
      {news.isPending && <Spinner />}
      {news.isError && <ErrorBox error={news.error} onRetry={() => void news.refetch()} />}
      {news.data?.length === 0 && <Empty>{t('news.empty')}</Empty>}
      <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {news.data?.map((n) => {
          const expired = n.expiresAt !== null && Date.parse(n.expiresAt) <= now;
          return (
            <Card
              key={n.id}
              className={cn('flex flex-col overflow-hidden', expired && 'opacity-60')}
            >
              {n.imageUrl && <img src={n.imageUrl} alt="" className="h-36 w-full object-cover" />}
              <div className="flex flex-1 flex-col gap-2 p-5">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-base font-bold">{n.title}</h2>
                  <div className="flex shrink-0 gap-1">
                    {n.pinned && (
                      <Badge tone="blue">
                        <Pin className="mr-1 h-3 w-3" />
                        {t('news.pinned')}
                      </Badge>
                    )}
                    {expired && <Badge tone="red">{t('news.expired')}</Badge>}
                  </div>
                </div>
                <p className="text-muted-foreground flex-1 text-sm whitespace-pre-line">{n.body}</p>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground text-xs">
                    {formatDateTime(n.publishedAt)}
                    {n.expiresAt && ' → ' + formatDateTime(n.expiresAt)}
                  </span>
                  {isManager && (
                    <div className="flex gap-1">
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={t('common.edit')}
                        onClick={() => setEdit(n)}
                      >
                        <Pencil className="h-4 w-4 text-sky-500" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={t('common.delete')}
                        onClick={() => setRemove(n)}
                      >
                        <Trash2 className="text-danger h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            </Card>
          );
        })}
      </div>
      <Dialog
        open={remove !== null}
        onClose={() => setRemove(null)}
        title={t('common.delete')}
        footer={
          <>
            <Button variant="outline" onClick={() => setRemove(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={del.isPending}
              onClick={() => remove && del.mutate(remove)}
            >
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className="text-sm">{remove && t('news.deleteConfirm', { title: remove.title })}</p>
      </Dialog>
      {edit && <NewsDialog news={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function NewsDialog({ news, onClose }: { news: ClubNews | null; onClose: () => void }) {
  const { club } = useClub();
  const [title, setTitle] = useState(news?.title ?? '');
  const [body, setBody] = useState(news?.body ?? '');
  const [imageUrl, setImageUrl] = useState(news?.imageUrl ?? '');
  const [pinned, setPinned] = useState(news?.pinned ?? false);
  const [until, setUntil] = useState(
    news?.expiresAt ? new Date(news.expiresAt).toISOString().slice(0, 10) : '',
  );
  const imageOk = !imageUrl.trim() || imageUrl.trim().startsWith('https://');
  const valid = title.trim().length > 0 && body.trim().length > 0 && imageOk;
  const save = useClubMutation<void>(
    () => {
      const payload = {
        title: title.trim(),
        body: body.trim(),
        imageUrl: imageUrl.trim() || null,
        pinned,
        // Tanlangan kun oxirigacha (klub vaqtida)
        expiresAt: until ? zonedToIso(until, '23:59', club.timezone) : null,
      };
      return news
        ? { path: `/news/${news.id}`, method: 'PATCH', body: payload }
        : { path: '/news', body: payload };
    },
    { invalidate: ['news'], success: t('common.saved'), onSuccess: onClose },
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={news ? t('news.edit') : t('news.add')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!valid} loading={save.isPending} onClick={() => save.mutate()}>
            {news ? t('common.save') : t('news.publish')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('news.titleLabel')}>
          <Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label={t('news.body')}>
          <textarea
            value={body}
            maxLength={2000}
            rows={5}
            onChange={(e) => setBody(e.target.value)}
            className="border-border bg-card focus-visible:ring-ring w-full rounded-lg border px-3 py-2 text-sm focus-visible:ring-2 focus-visible:outline-none"
          />
        </Field>
        <Field
          label={t('news.image')}
          hint={t('news.imageHint')}
          error={!imageOk ? t('news.imageHint') : null}
        >
          <Input
            value={imageUrl}
            placeholder="https://…"
            onChange={(e) => setImageUrl(e.target.value)}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('news.until')} hint={t('news.untilHint')}>
            <Input
              type="date"
              value={until}
              min={clubDay(club.timezone)}
              onChange={(e) => setUntil(e.target.value)}
            />
          </Field>
          <div className="flex items-center gap-3 pt-6 text-sm">
            <Switch checked={pinned} onChange={setPinned} label={t('news.pinned')} />
            {t('news.pin')}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
