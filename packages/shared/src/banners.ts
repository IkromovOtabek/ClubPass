import { z } from 'zod';

// --- Mijoz kompyuteri ekranidagi bannerlar (karusel) ---

export const BANNER_KINDS = ['GAME', 'PROMO'] as const;
export type BannerKind = (typeof BANNER_KINDS)[number];

/** Slayd almashish oralig'i (soniya) */
export const BANNER_INTERVAL_MIN_SEC = 3;
export const BANNER_INTERVAL_MAX_SEC = 60;
export const BANNER_INTERVAL_DEFAULT_SEC = 8;
/** Agentga boradigan faol bannerlar soni */
export const MAX_AGENT_BANNERS = 10;
/** Banner videosi (MP4) chegarasi */
export const MAX_BANNER_VIDEO_BYTES = 15 * 1024 * 1024;

/** Rasm: https havola yoki klub yuklagan `asset:<uuid>` */
const bannerImage = z
  .string()
  .trim()
  .max(500)
  .refine(
    (v) => v.startsWith('https://') || /^asset:[0-9a-f-]{36}$/i.test(v),
    'Rasm havolasi https bilan boshlansin',
  );

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const bannerFields = z.object({
  kind: z.enum(BANNER_KINDS),
  /** GAME: katalogdagi o'yin */
  gameId: z.uuid().nullable().optional(),
  /** PROMO'da majburiy; GAME'da bo'sh bo'lsa o'yin nomi */
  title: optionalText(80),
  body: optionalText(300),
  /** Tugma yozuvi; bo'sh — GAME'da «O'ynash», PROMO'da tugmasiz */
  buttonText: optionalText(24),
  /** Bo'sh — GAME'da o'yin muqovasi */
  imageUrl: bannerImage.nullable().optional(),
  /** Faqat o'chirish uchun (null); video `POST .../banners/:id/video` bilan yuklanadi */
  videoUrl: z.null().optional(),
  /** O'yinlar oynasida (sessiya paytida) */
  onLauncher: z.boolean().optional(),
  /** Qulf ekranida (QR oynasi ostida) */
  onLock: z.boolean().optional(),
  isActive: z.boolean().optional(),
  startsAt: z.iso.datetime({ offset: true }).nullable().optional(),
  endsAt: z.iso.datetime({ offset: true }).nullable().optional(),
});

type BannerShape = z.infer<typeof bannerFields>;

function checkBanner(v: Partial<BannerShape>, ctx: z.RefinementCtx, full: boolean) {
  if (full && v.kind === 'GAME' && !v.gameId) {
    ctx.addIssue({ code: 'custom', path: ['gameId'], message: "O'yinni tanlang" });
  }
  if (full && v.kind === 'PROMO' && !v.title) {
    ctx.addIssue({ code: 'custom', path: ['title'], message: 'Sarlavha kiriting' });
  }
  if (v.startsAt && v.endsAt && new Date(v.endsAt) <= new Date(v.startsAt)) {
    ctx.addIssue({
      code: 'custom',
      path: ['endsAt'],
      message: "Tugash vaqti boshlanishdan keyin bo'lsin",
    });
  }
}

export const createBannerSchema = bannerFields.superRefine((v, ctx) => checkBanner(v, ctx, true));
export type CreateBannerInput = z.infer<typeof createBannerSchema>;

export const updateBannerSchema = bannerFields.partial().superRefine((v, ctx) => {
  if (Object.keys(v).length === 0) {
    ctx.addIssue({ code: 'custom', message: "Kamida bitta maydon o'zgarishi kerak" });
  }
  checkBanner(v, ctx, false);
});
export type UpdateBannerInput = z.infer<typeof updateBannerSchema>;

export const reorderBannersSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(100),
});
export type ReorderBannersInput = z.infer<typeof reorderBannersSchema>;

export const bannerSettingsSchema = z.object({
  intervalSec: z.number().int().min(BANNER_INTERVAL_MIN_SEC).max(BANNER_INTERVAL_MAX_SEC),
});
export type BannerSettingsInput = z.infer<typeof bannerSettingsSchema>;
