import { z } from 'zod';
import { discountTiersSchema } from './pricing';
import { cashTopupSchema, customerSearchQuerySchema } from './schemas';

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

/** Tiyin, raqamli satr */
const tiyin = z.string().regex(/^\d{1,15}$/);

/** Hamyon sessiyasining joriy holati (o'zgarish emas — shuning uchun takror yuborish xavfsiz) */
export const holdStateSchema = z.object({
  sessionId: z.uuid(),
  ended: z.boolean(),
  /** O'yin vaqti uchun sarflangani: asosiy va bonus hisobdan */
  main: tiyin,
  bonus: tiyin,
  pricePerMinute: tiyin,
  /** Bar buyurtmalari; bekor qilingani 0 */
  orders: z
    .array(z.object({ id: z.uuid(), main: tiyin, bonus: tiyin, delivered: z.boolean() }))
    .max(500),
});
export type HoldState = z.infer<typeof holdStateSchema>;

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
  holds: z.array(holdStateSchema).max(SYNC_MAX_ROWS).optional(),
});
export type SyncPushInput = z.infer<typeof syncPushSchema>;

export const syncPushResultSchema = z.object({
  license: z.string().nullable(),
  /** Ochiq hamyon sessiyalari uchun bulutda hozirgacha JAMI ushlangan pul (takror kelsa zararsiz) */
  holds: z.array(z.object({ sessionId: z.uuid(), main: tiyin, bonus: tiyin })).optional(),
});

// ---------------------------------------------------------------- Hamyon va QR

/** Hamyon sessiyasi uchun oldindan ushlab turiladigan vaqt; internet uzilsa o'yin shungacha davom etadi */
export const HOLD_MINUTES = 180;
/** Ushlangani shundan kam qolsa va internet bo'lsa — yana to'ldiriladi */
export const HOLD_REFILL_MINUTES = 120;
/** Glavniy shuncha soat jim tursa, ushlangan pul oxirgi ma'lum holat bo'yicha hisob-kitob qilinadi */
export const HOLD_EXPIRE_HOURS = 72;
/** Buyruq so'rovi (long poll) bulutda shuncha kutadi */
export const POLL_WAIT_MS = 25_000;

const commandBase = { id: z.uuid() };
/** Bulut → glavniy buyruqlari */
export const glavniyCommandSchema = z.discriminatedUnion('type', [
  z.object({
    ...commandBase,
    type: z.literal('start'),
    sessionId: z.uuid(),
    pcId: z.uuid(),
    packageId: z.uuid().nullable(),
    user: z.object({ id: z.uuid(), firstName: z.string().nullable() }),
    discountPct: z.number().int().min(0).max(100),
    main: tiyin,
    bonus: tiyin,
  }),
  z.object({ ...commandBase, type: z.literal('end'), sessionId: z.uuid() }),
  /** Natijasi noma'lum qolgan `start`: sessiya glavniyda bormi */
  z.object({ ...commandBase, type: z.literal('check'), sessionId: z.uuid() }),
  /** Ekrandagi QR skanerlandi — yangisi kerak */
  z.object({ ...commandBase, type: z.literal('qr'), pcId: z.uuid() }),
]);
export type GlavniyCommand = z.infer<typeof glavniyCommandSchema>;

export const glavniyCommandResultSchema = z.object({
  id: z.uuid(),
  ok: z.boolean(),
  status: z.number().int().min(400).max(599).optional(),
  message: z.string().max(500).optional(),
});
export type GlavniyCommandResult = z.infer<typeof glavniyCommandResultSchema>;

export const glavniyPollSchema = z.object({
  results: z.array(glavniyCommandResultSchema).max(100),
  /** Mijozga ta'sir qiladigan klub sozlamalari (glavniyda o'zgaradi) */
  club: z.object({
    discountTiers: discountTiersSchema.nullable(),
    cashbackBps: z.number().int().min(0).max(10_000),
  }),
});
export type GlavniyPollInput = z.infer<typeof glavniyPollSchema>;

export const glavniyPollResultSchema = z.object({
  commands: z.array(glavniyCommandSchema),
  /** Mini App havolasi: https://t.me/<bot>/<app> */
  miniAppUrl: z.string(),
});

export const glavniyQrSchema = z.object({ pcId: z.uuid() });
export const glavniyCustomersSchema = customerSearchQuerySchema;
export const glavniyCustomerSchema = z.object({
  id: z.uuid(),
  firstName: z.string().nullable(),
  phone: z.string().nullable(),
  telegramId: z.string().nullable(),
  balance: tiyin,
  bonusBalance: tiyin,
});

/** Kassada naqd to'ldirish: pul glavniydagi smenada, hamyon bulutda */
export const glavniyTopupSchema = cashTopupSchema.extend({
  userId: z.uuid(),
  staffId: z.uuid(),
  shiftId: z.uuid(),
});
export type GlavniyTopupInput = z.infer<typeof glavniyTopupSchema>;
export const glavniyTopupResultSchema = z.object({ customer: glavniyCustomerSchema });

/** Bulut panelidagi holat */
export interface GlavniyStatus {
  linked: boolean;
  computerName: string | null;
  linkedAt: string | null;
  lastSyncAt: string | null;
  /** Hozir aloqada: QR va hamyon ishlaydi */
  online: boolean;
}

/** Glavniy panelidagi holat */
export interface CloudLinkStatus {
  linked: boolean;
  /** Bulutda uzilgan: yozuvlar yuborilmayapti */
  revoked: boolean;
  url: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  /** Hozir bulut bilan aloqada: QR va hamyon ishlaydi */
  online: boolean;
  /** Yuborilishini kutayotgan yozuvlar */
  pending: number;
}
