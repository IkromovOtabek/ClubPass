'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  GalleryHorizontalEnd,
  Gamepad2,
  Lock,
  Megaphone,
  Monitor,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  BANNER_INTERVAL_DEFAULT_SEC,
  BANNER_INTERVAL_MAX_SEC,
  BANNER_INTERVAL_MIN_SEC,
  MAX_BANNER_VIDEO_BYTES,
} from '@clubpass/shared';
import { api, errorText } from '@/lib/api';
import { useToast } from '@/components/toast';
import { clubKey, useClub } from '@/lib/club';
import { useClubMutation, useGames } from '@/lib/queries';
import { clubDay, zonedToIso } from '@/lib/time';
import type { PcBanner } from '@/lib/types';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import { BannerCarousel, BannerSlideView, type BannerSlide } from '@/components/pc-banner';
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
  Select,
  Spinner,
  Switch,
} from '@/components/ui';

interface BannersResponse {
  items: PcBanner[];
  intervalSec: number;
}

/** Agentga boradigan ko'rinish: GAME'da bo'sh sarlavha/rasm — o'yinniki */
function slideOf(
  b: Pick<
    PcBanner,
    'id' | 'kind' | 'title' | 'body' | 'buttonText' | 'imageUrl' | 'videoUrl' | 'game'
  >,
): BannerSlide {
  return {
    id: b.id,
    kind: b.kind,
    title: b.title ?? b.game?.name ?? '',
    body: b.body,
    buttonText: b.buttonText,
    imageUrl: b.imageUrl ?? (b.kind === 'GAME' ? (b.game?.iconUrl ?? null) : null),
    videoUrl: b.videoUrl,
  };
}

/** ISO → klub vaqtidagi kun "YYYY-MM-DD" */
function isoToDay(iso: string | null, timeZone: string): string {
  return iso ? new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(iso)) : '';
}

/** Kompyuter ekrani bannerlari: o'yin tavsiyasi yoki yangilik/reklama, karusel bo'lib almashadi. */
export default function BannersPage() {
  const { club, base, isManager } = useClub();
  const [edit, setEdit] = useState<PcBanner | 'new' | null>(null);
  const [remove, setRemove] = useState<PcBanner | null>(null);
  const [now] = useState(() => Date.now());
  const banners = useQuery({
    queryKey: clubKey(club.id, 'banners'),
    queryFn: () => api<BannersResponse>(base + '/banners'),
  });
  const items = banners.data?.items ?? [];
  const live = (b: PcBanner) =>
    b.isActive &&
    (b.kind === 'PROMO' || b.game?.isActive === true) &&
    (!b.startsAt || Date.parse(b.startsAt) <= now) &&
    (!b.endsAt || Date.parse(b.endsAt) > now);

  const reorder = useClubMutation<string[]>(
    (ids) => ({ path: '/banners/order', method: 'PUT', body: { ids } }),
    { invalidate: ['banners'] },
  );
  const toggle = useClubMutation<PcBanner>(
    (b) => ({ path: `/banners/${b.id}`, method: 'PATCH', body: { isActive: !b.isActive } }),
    { invalidate: ['banners'] },
  );
  const del = useClubMutation<PcBanner>((b) => ({ path: `/banners/${b.id}`, method: 'DELETE' }), {
    invalidate: ['banners'],
    success: t('common.saved'),
    onSuccess: () => setRemove(null),
  });
  const move = (i: number, d: number) => {
    const ids = items.map((b) => b.id);
    [ids[i], ids[i + d]] = [ids[i + d]!, ids[i]!];
    reorder.mutate(ids);
  };

  const preview = items.filter(live).map(slideOf);

  return (
    <>
      <PageHeader
        title={t('banners.title')}
        icon={GalleryHorizontalEnd}
        actions={
          isManager && (
            <Button onClick={() => setEdit('new')} variant="emerald">
              <Plus className="h-4 w-4" />
              {t('banners.add')}
            </Button>
          )
        }
      />
      <p className="text-muted-foreground -mt-4 mb-6 text-sm">{t('banners.subtitle')}</p>
      {banners.isPending && <Spinner />}
      {banners.isError && <ErrorBox error={banners.error} onRetry={() => void banners.refetch()} />}
      {banners.data && (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex min-w-0 flex-col gap-4">
            <Card className="overflow-hidden bg-[#070b1a] p-4">
              <div className="mb-3 text-xs font-semibold tracking-[0.2em] text-cyan-300/80 uppercase">
                {t('banners.livePreview')}
              </div>
              {preview.length > 0 ? (
                <BannerCarousel
                  banners={preview}
                  intervalSec={banners.data.intervalSec}
                  className="aspect-[4.4/1] text-[clamp(10px,1.1vw,16px)]"
                />
              ) : (
                <div className="flex aspect-[4.4/1] items-center justify-center rounded-3xl border border-dashed border-white/20 text-sm text-white/50">
                  {t('banners.noLive')}
                </div>
              )}
            </Card>
            {items.length === 0 && <Empty>{t('banners.empty')}</Empty>}
            {items.map((b, i) => {
              const isLive = live(b);
              const scheduled = b.startsAt !== null && Date.parse(b.startsAt) > now;
              const expired = b.endsAt !== null && Date.parse(b.endsAt) <= now;
              return (
                <Card
                  key={b.id}
                  className={cn(
                    'flex flex-col gap-4 p-4 md:flex-row md:items-center',
                    !isLive && 'opacity-70',
                  )}
                >
                  <div className="aspect-[4.4/1] w-full shrink-0 text-[7px] md:w-64">
                    <BannerSlideView banner={slideOf(b)} className="rounded-xl" />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-bold">{slideOf(b).title}</span>
                      <Badge tone={b.kind === 'GAME' ? 'blue' : 'amber'}>
                        {b.kind === 'GAME' ? t('banners.kindGame') : t('banners.kindPromo')}
                      </Badge>
                      {!b.isActive && <Badge>{t('banners.off')}</Badge>}
                      {b.kind === 'GAME' && b.game && !b.game.isActive && (
                        <Badge tone="red">{t('banners.gameOff')}</Badge>
                      )}
                      {scheduled && <Badge tone="blue">{t('banners.scheduled')}</Badge>}
                      {expired && <Badge tone="red">{t('banners.expired')}</Badge>}
                    </div>
                    <div className="text-muted-foreground flex flex-wrap gap-3 text-xs">
                      {b.onLauncher && (
                        <span className="flex items-center gap-1">
                          <Monitor className="h-3.5 w-3.5" />
                          {t('banners.onLauncher')}
                        </span>
                      )}
                      {b.onLock && (
                        <span className="flex items-center gap-1">
                          <Lock className="h-3.5 w-3.5" />
                          {t('banners.onLock')}
                        </span>
                      )}
                      {(b.startsAt || b.endsAt) && (
                        <span>
                          {isoToDay(b.startsAt, club.timezone) || '…'} →{' '}
                          {isoToDay(b.endsAt, club.timezone) || '…'}
                        </span>
                      )}
                    </div>
                  </div>
                  {isManager && (
                    <div className="flex shrink-0 items-center gap-1">
                      <Switch
                        checked={b.isActive}
                        onChange={() => toggle.mutate(b)}
                        label={t('banners.active')}
                      />
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={t('banners.up')}
                        disabled={i === 0 || reorder.isPending}
                        onClick={() => move(i, -1)}
                      >
                        <ArrowUp className="h-4 w-4" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={t('banners.down')}
                        disabled={i === items.length - 1 || reorder.isPending}
                        onClick={() => move(i, 1)}
                      >
                        <ArrowDown className="h-4 w-4" />
                      </Button>
                      <Button
                        size="icon"
                        variant="blue"
                        aria-label={t('common.edit')}
                        onClick={() => setEdit(b)}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        size="icon"
                        variant="red"
                        aria-label={t('common.delete')}
                        onClick={() => setRemove(b)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
          <IntervalCard
            key={banners.data.intervalSec}
            value={banners.data.intervalSec}
            disabled={!isManager}
          />
        </div>
      )}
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
        <p className="text-sm">
          {remove && t('banners.deleteConfirm', { title: slideOf(remove).title })}
        </p>
      </Dialog>
      {edit && <BannerDialog banner={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function IntervalCard({ value, disabled }: { value: number; disabled: boolean }) {
  const [sec, setSec] = useState(String(value || BANNER_INTERVAL_DEFAULT_SEC));
  const n = Number(sec);
  const ok = Number.isInteger(n) && n >= BANNER_INTERVAL_MIN_SEC && n <= BANNER_INTERVAL_MAX_SEC;
  const save = useClubMutation<void>(
    () => ({ path: '/banners/settings', method: 'PUT', body: { intervalSec: n } }),
    { invalidate: ['banners'], success: t('common.saved') },
  );
  return (
    <Card className="flex h-fit flex-col gap-3 p-5">
      <div className="font-bold">{t('banners.settings')}</div>
      <Field
        label={t('banners.interval')}
        hint={t('banners.intervalHint', {
          min: BANNER_INTERVAL_MIN_SEC,
          max: BANNER_INTERVAL_MAX_SEC,
        })}
        error={
          ok
            ? null
            : t('banners.intervalHint', {
                min: BANNER_INTERVAL_MIN_SEC,
                max: BANNER_INTERVAL_MAX_SEC,
              })
        }
      >
        <Input
          type="number"
          min={BANNER_INTERVAL_MIN_SEC}
          max={BANNER_INTERVAL_MAX_SEC}
          value={sec}
          disabled={disabled}
          onChange={(e) => setSec(e.target.value)}
        />
      </Field>
      {!disabled && (
        <Button
          disabled={!ok || n === value}
          loading={save.isPending}
          onClick={() => save.mutate()}
        >
          {t('common.save')}
        </Button>
      )}
      <p className="text-muted-foreground text-xs">{t('banners.howItWorks')}</p>
    </Card>
  );
}

function BannerDialog({ banner, onClose }: { banner: PcBanner | null; onClose: () => void }) {
  const { club, base } = useClub();
  const toast = useToast();
  const qc = useQueryClient();
  const games = useGames();
  const [kind, setKind] = useState<PcBanner['kind']>(banner?.kind ?? 'GAME');
  const [gameId, setGameId] = useState(banner?.gameId ?? '');
  const [title, setTitle] = useState(banner?.title ?? '');
  const [body, setBody] = useState(banner?.body ?? '');
  const [buttonText, setButtonText] = useState(banner?.buttonText ?? '');
  const [imageUrl, setImageUrl] = useState(banner?.imageUrl ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState(banner?.videoUrl ?? null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreview, setVideoPreview] = useState<string | null>(null);
  const videoTooBig = (videoFile?.size ?? 0) > MAX_BANNER_VIDEO_BYTES;
  const [onLauncher, setOnLauncher] = useState(banner?.onLauncher ?? true);
  const [onLock, setOnLock] = useState(banner?.onLock ?? true);
  const [from, setFrom] = useState(isoToDay(banner?.startsAt ?? null, club.timezone));
  const [until, setUntil] = useState(isoToDay(banner?.endsAt ?? null, club.timezone));

  const activeGames = (games.data ?? []).filter((g) => g.isActive || g.id === gameId);
  const game = activeGames.find((g) => g.id === gameId) ?? null;
  const img = imageUrl.trim();
  const imageOk = !img || img.startsWith('https://') || img.startsWith('asset:');
  const datesOk = !from || !until || until >= from;
  const valid =
    imageOk &&
    !videoTooBig &&
    datesOk &&
    (onLauncher || onLock) &&
    (kind === 'GAME' ? gameId !== '' : title.trim().length > 0);

  const save = useClubMutation<void, PcBanner>(
    () => {
      const payload = {
        kind,
        gameId: kind === 'GAME' ? gameId : null,
        title: title.trim() || null,
        body: body.trim() || null,
        buttonText: buttonText.trim() || null,
        imageUrl: img || null,
        // Mavjud video olib tashlansa — o'chadi (yangisi saqlangach yuklanadi)
        ...(banner?.videoUrl && !videoUrl && { videoUrl: null }),
        onLauncher,
        onLock,
        // Kun boshidan / kun oxirigacha (klub vaqtida)
        startsAt: from ? zonedToIso(from, '00:00', club.timezone) : null,
        endsAt: until ? zonedToIso(until, '23:59', club.timezone) : null,
      };
      return banner
        ? { path: `/banners/${banner.id}`, method: 'PATCH', body: payload }
        : { path: '/banners', body: payload };
    },
    {
      invalidate: ['banners'],
      success: t('common.saved'),
      onSuccess: async (saved) => {
        // Tanlangan fayl — banner saqlangach yuklanadi (yangi bannerda id kerak)
        for (const [f, kind] of [
          [file, 'image'],
          [videoFile, 'video'],
        ] as const) {
          if (!f) continue;
          const form = new FormData();
          form.append('file', f);
          await api(base + `/banners/${saved.id}/${kind}`, { method: 'POST', body: form }).catch(
            (err: unknown) => toast(errorText(err), 'error'),
          );
        }
        if (file || videoFile) {
          await qc.invalidateQueries({ queryKey: clubKey(club.id, 'banners') });
        }
        onClose();
      },
    },
  );

  const slide = slideOf({
    id: banner?.id ?? 'new',
    kind,
    title: title.trim() || null,
    body: body.trim() || null,
    buttonText: buttonText.trim() || null,
    imageUrl: filePreview ?? (img || null),
    videoUrl: videoPreview ?? videoUrl,
    game: kind === 'GAME' ? game : null,
  });

  return (
    <Dialog
      open
      onClose={onClose}
      title={banner ? t('banners.edit') : t('banners.add')}
      className="max-w-2xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!valid} loading={save.isPending} onClick={() => save.mutate()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="aspect-[4.4/1] w-full bg-[#070b1a] text-[9px] sm:text-[11px]">
          <BannerSlideView banner={slide} className="rounded-xl" />
        </div>
        <div className="grid grid-cols-2 gap-2">
          {(['GAME', 'PROMO'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className={cn(
                'flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-sm font-semibold transition-colors',
                kind === k
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border hover:bg-muted',
              )}
            >
              {k === 'GAME' ? <Gamepad2 className="h-4 w-4" /> : <Megaphone className="h-4 w-4" />}
              {k === 'GAME' ? t('banners.kindGame') : t('banners.kindPromo')}
            </button>
          ))}
        </div>
        {kind === 'GAME' && (
          <Field label={t('banners.game')}>
            <Select value={gameId} onChange={(e) => setGameId(e.target.value)}>
              <option value="">{t('banners.pickGame')}</option>
              {activeGames.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field
          label={kind === 'GAME' ? t('banners.titleOptional') : t('banners.titleLabel')}
          hint={kind === 'GAME' ? t('banners.titleGameHint') : undefined}
        >
          <Input
            value={title}
            maxLength={80}
            placeholder={kind === 'GAME' ? (game?.name ?? '') : t('banners.titlePlaceholder')}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field label={t('banners.body')}>
          <textarea
            value={body}
            maxLength={300}
            rows={3}
            placeholder={t('banners.bodyPlaceholder')}
            onChange={(e) => setBody(e.target.value)}
            className="border-border bg-card focus-visible:ring-ring w-full rounded-lg border px-3 py-2 text-sm focus-visible:ring-2 focus-visible:outline-none"
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label={t('banners.button')}
            hint={kind === 'GAME' ? t('banners.buttonGameHint') : t('banners.buttonPromoHint')}
          >
            <Input
              value={buttonText}
              maxLength={24}
              placeholder={kind === 'GAME' ? t('pcsim.play') : ''}
              onChange={(e) => setButtonText(e.target.value)}
            />
          </Field>
          <Field
            label={t('banners.image')}
            hint={kind === 'GAME' ? t('banners.imageGameHint') : t('banners.imageHint')}
            error={imageOk ? null : t('banners.imageHint')}
          >
            <div className="flex gap-2">
              <Input
                value={file ? file.name : imageUrl}
                placeholder="https://…"
                disabled={file !== null}
                onChange={(e) => setImageUrl(e.target.value)}
              />
              <label className="border-border hover:bg-muted flex h-9 shrink-0 cursor-pointer items-center rounded-lg border px-3">
                <Upload className="h-4 w-4" />
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setFile(f);
                    setFilePreview(f ? URL.createObjectURL(f) : null);
                  }}
                />
              </label>
              {(file || imageUrl) && (
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-9 w-9 shrink-0"
                  aria-label={t('common.delete')}
                  onClick={() => {
                    setFile(null);
                    setFilePreview(null);
                    setImageUrl('');
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>
          </Field>
        </div>
        <Field
          label={t('banners.video')}
          hint={t('banners.videoHint')}
          error={videoTooBig ? t('banners.videoTooBig') : null}
        >
          <div className="flex gap-2">
            <Input
              value={videoFile ? videoFile.name : videoUrl ? t('banners.videoUploaded') : ''}
              placeholder={t('banners.videoPlaceholder')}
              readOnly
            />
            <label className="border-border hover:bg-muted flex h-9 shrink-0 cursor-pointer items-center rounded-lg border px-3">
              <Upload className="h-4 w-4" />
              <input
                type="file"
                accept="video/mp4"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setVideoFile(f);
                  setVideoPreview(f ? URL.createObjectURL(f) : null);
                }}
              />
            </label>
            {(videoFile || videoUrl) && (
              <Button
                size="icon"
                variant="ghost"
                className="h-9 w-9 shrink-0"
                aria-label={t('common.delete')}
                onClick={() => {
                  setVideoFile(null);
                  setVideoPreview(null);
                  setVideoUrl(null);
                }}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('banners.from')} hint={t('banners.fromHint')}>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field
            label={t('banners.until')}
            hint={t('banners.untilHint')}
            error={datesOk ? null : t('banners.datesError')}
          >
            <Input
              type="date"
              value={until}
              min={from || clubDay(club.timezone)}
              onChange={(e) => setUntil(e.target.value)}
            />
          </Field>
        </div>
        <div className="flex flex-col gap-2 text-sm">
          <div className="font-medium">{t('banners.where')}</div>
          <div className="flex items-center gap-3">
            <Switch checked={onLauncher} onChange={setOnLauncher} label={t('banners.onLauncher')} />
            <Monitor className="text-muted-foreground h-4 w-4" />
            {t('banners.onLauncherHint')}
          </div>
          <div className="flex items-center gap-3">
            <Switch checked={onLock} onChange={setOnLock} label={t('banners.onLock')} />
            <Lock className="text-muted-foreground h-4 w-4" />
            {t('banners.onLockHint')}
          </div>
          {!onLauncher && !onLock && (
            <span className="text-danger text-xs">{t('banners.whereError')}</span>
          )}
        </div>
      </div>
    </Dialog>
  );
}
