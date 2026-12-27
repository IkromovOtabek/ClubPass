import { z } from 'zod';

/**
 * Glavniy (klubdagi server) ↔ bulut. Glavniy — klub ma'lumotining egasi: bog'langanda bulutdan sozlamalarni
 * bir marta oladi, keyin o'zgarishlarni bulutga yuboradi. Bulutda klub faqat ko'riladi.
 */

/** Panelda ko'rinadigan bir martalik kod (adashtiradigan belgilarsiz) */
export const GLAVNIY_CODE_LENGTH = 10;
export const GLAVNIY_CODE_TTL_SEC = 15 * 60;
/** Bulut paneli manzili (formada o'zgartirsa bo'ladi) */
export const DEFAULT_CLOUD_URL = 'https://admin.189-74-97-157.sslip.io';
/** Bitta so'rovdagi qatorlar soni chegarasi */
export const SYNC_MAX_ROWS = 200;

const glavniyCode = z
  .string()
  .trim()
  .toUpperCase()
  .transform((s) => s.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^[A-HJ-NP-Z2-9]{10}$/, "Kod noto'g'ri"));

/** Glavniydagi forma: bulut manzili va kod */
export const linkCloudSchema = z.object({
  code: glavniyCode,
  url: z.string().trim().min(3).max(200),
});
export type LinkCloudInput = z.infer<typeof linkCloudSchema>;

/** Glavniy → bulut: kodni maxfiy kalitga almashtirish */
export const glavniyClaimSchema = z.object({
  code: glavniyCode,
  serverId: z.string().min(1).max(64),
  computerName: z.string().max(100).nullable(),
  /** Glavniyda klub allaqachon bor (qayta ulash): boshqa klub kodi bo'lsa — rad */
  clubId: z.uuid().nullable(),
});
export type GlavniyClaimInput = z.infer<typeof glavniyClaimSchema>;

const row = z.record(z.string().max(64), z.unknown());

export const glavniyAssetSchema = z.object({
  id: z.uuid(),
  kind: z.string().max(40),
  mime: z.string().max(100),
  size: z.number().int().nonnegative(),
});
export type GlavniyAsset = z.infer<typeof glavniyAssetSchema>;

export const glavniyClaimResultSchema = z.object({
  secret: z.string().min(20).max(200),
  clubId: z.uuid(),
  clubName: z.string(),
  license: z.string().nullable(),
  /** Import qilinadigan jadvallar, bog'liqlik tartibida; qayta ulashda bo'sh */
  tables: z.array(z.object({ table: z.string().max(40), rows: z.array(row) })),
  assets: z.array(glavniyAssetSchema),
});
export type GlavniyClaimResult = z.infer<typeof glavniyClaimResultSchema>;

export const syncPushSchema = z.object({
  /** O'suvchi raqam: bulut kichik yoki teng raqamni qabul qilmaydi */
  batch: z.number().int().positive(),
  changes: z
    .array(
      z.object({
        table: z.string().max(40),
        rows: z.array(row).max(SYNC_MAX_ROWS),
        deleted: z.array(z.uuid()).max(SYNC_MAX_ROWS),
      }),
    )
    .max(40),
  licenseUntil: z.iso.datetime().nullable(),
});
export type SyncPushInput = z.infer<typeof syncPushSchema>;

export const syncPushResultSchema = z.object({ license: z.string().nullable() });

/** Bulut panelidagi holat */
export interface GlavniyStatus {
  linked: boolean;
  computerName: string | null;
  linkedAt: string | null;
  lastSyncAt: string | null;
}

/** Glavniy panelidagi holat */
export interface CloudLinkStatus {
  linked: boolean;
  /** Bulutda uzilgan: yozuvlar yuborilmayapti */
  revoked: boolean;
  url: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  /** Yuborilishini kutayotgan yozuvlar */
  pending: number;
}
