'use client';

import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Megaphone, Play } from 'lucide-react';
import type { CatalogBanner } from '@clubpass/shared';
import { assetSrc } from '@/lib/assets';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';

/** Slayd uchun kerakli maydonlar (agent katalogidagi banner bilan bir xil) */
export type BannerSlide = Pick<
  CatalogBanner,
  'id' | 'kind' | 'title' | 'body' | 'buttonText' | 'imageUrl'
> & { gameId?: string | null; videoUrl?: string | null };

/**
 * Mijoz kompyuteri ekranidagi bitta banner slaydi (Windows agentidagi `BannerCarousel` bilan bir xil):
 * xira rasm fon, o'ngda rasm (yoki to'liq video fon), chapda belgi, sarlavha, matn va tugma.
 */
export function BannerSlideView({
  banner,
  onAction,
  noGameButton,
  className,
}: {
  banner: BannerSlide;
  onAction?: () => void;
  /** Qulf ekrani: o'yin ochib bo'lmaydi — GAME tugmasi ko'rsatilmaydi */
  noGameButton?: boolean;
  className?: string;
}) {
  const img = assetSrc(banner.imageUrl);
  const video = assetSrc(banner.videoUrl ?? null);
  const button =
    banner.kind === 'GAME'
      ? noGameButton
        ? null
        : (banner.buttonText ?? t('pcsim.play'))
      : banner.buttonText;
  return (
    <div
      className={cn(
        'relative h-full w-full overflow-hidden rounded-3xl border border-white/15 bg-linear-to-r from-cyan-500/30 via-indigo-500/25 to-fuchsia-500/30 text-white',
        className,
      )}
    >
      {video ? (
        // Video — slayd foni (o'ng tomonga taqaladi, matn chapda ustida)
        <video
          src={video}
          autoPlay
          muted
          loop
          playsInline
          className="absolute inset-0 h-full w-full object-cover object-right"
        />
      ) : (
        img && (
          <>
            <img
              src={img}
              alt=""
              className="absolute inset-0 h-full w-full scale-110 object-cover opacity-55 blur-2xl"
            />
            <img
              src={img}
              alt=""
              className={cn(
                'absolute shadow-2xl',
                banner.kind === 'GAME'
                  ? 'top-1/2 right-[5%] h-[84%] max-w-[45%] -translate-y-1/2 rounded-2xl object-cover'
                  : 'inset-y-0 right-0 h-full w-[62%] object-cover [mask-image:linear-gradient(to_right,transparent,black_35%)]',
              )}
            />
          </>
        )
      )}
      <div
        className={cn(
          'absolute inset-0 bg-linear-to-r to-transparent',
          video ? 'from-black/60 via-black/15' : 'from-black/85 via-black/45',
        )}
      />
      <div className="relative flex h-full max-w-[64%] flex-col justify-center gap-2 px-[4%]">
        <span
          className={cn(
            'flex items-center gap-1.5 self-start rounded-full px-3 py-1 text-[0.7em] font-bold tracking-[0.2em] uppercase',
            banner.kind === 'GAME' ? 'bg-cyan-400 text-black' : 'bg-fuchsia-500 text-white',
          )}
        >
          {banner.kind === 'GAME' ? (
            <Play className="h-3 w-3 fill-current" />
          ) : (
            <Megaphone className="h-3 w-3" />
          )}
          {banner.kind === 'GAME' ? t('banners.badgeGame') : t('banners.badgePromo')}
        </span>
        <div className="line-clamp-2 text-[2.2em] leading-tight font-black tracking-wide">
          {banner.title || '—'}
        </div>
        {banner.body && (
          <div className="line-clamp-2 text-[1em] whitespace-pre-line text-white/75">
            {banner.body}
          </div>
        )}
        {button && (
          <button
            type="button"
            onClick={onAction}
            className={cn(
              'mt-2 flex items-center gap-2 self-start rounded-xl px-6 py-2.5 text-[0.95em] font-black tracking-wider uppercase transition-transform hover:scale-105',
              banner.kind === 'GAME' ? 'bg-cyan-400 text-black' : 'bg-white text-black',
            )}
          >
            {banner.kind === 'GAME' && <Play className="h-4 w-4 fill-current" />}
            {button}
          </button>
        )}
      </div>
    </div>
  );
}

/** Avtomatik almashadigan banner karuseli: nuqtalar, strelkalar, sichqoncha ustida — to'xtaydi */
export function BannerCarousel({
  banners,
  intervalSec,
  onAction,
  noGameButton,
  className,
}: {
  banners: BannerSlide[];
  intervalSec: number;
  onAction?: (banner: BannerSlide) => void;
  noGameButton?: boolean;
  className?: string;
}) {
  const [index, setIndex] = useState(0);
  const [hover, setHover] = useState(false);
  const count = banners.length;
  const current = count > 0 ? index % count : 0;

  useEffect(() => {
    if (count < 2 || hover) return;
    const id = setInterval(() => setIndex((i) => (i + 1) % count), intervalSec * 1000);
    return () => clearInterval(id);
  }, [count, hover, intervalSec]);

  if (count === 0) return null;
  const go = (d: number) => setIndex((current + d + count) % count);

  return (
    <div
      className={cn('group relative', className)}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {banners.map((b, i) => (
        <div
          key={b.id}
          className={cn(
            'absolute inset-0 transition-opacity duration-700',
            i === current ? 'opacity-100' : 'pointer-events-none opacity-0',
          )}
        >
          <BannerSlideView banner={b} onAction={() => onAction?.(b)} noGameButton={noGameButton} />
        </div>
      ))}
      {count > 1 && (
        <>
          <button
            type="button"
            aria-label="‹"
            onClick={() => go(-1)}
            className="absolute top-1/2 left-3 -translate-y-1/2 rounded-full bg-black/40 p-2 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-black/60"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            aria-label="›"
            onClick={() => go(1)}
            className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full bg-black/40 p-2 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-black/60"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
          <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5">
            {banners.map((b, i) => (
              <button
                key={b.id}
                type="button"
                aria-label={String(i + 1)}
                onClick={() => setIndex(i)}
                className={cn(
                  'h-1.5 rounded-full transition-all',
                  i === current ? 'w-6 bg-white' : 'w-1.5 bg-white/40 hover:bg-white/70',
                )}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
