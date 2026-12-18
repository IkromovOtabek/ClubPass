import { z } from 'zod';
import { actionReason } from './security';
import { CASH_ROUNDING_STEPS, discountTiersSchema, weekdaysMaskSchema } from './pricing';
import { nonNegativeTiyinSchema } from './loyalty';
import { positiveTiyinSchema } from './money';
import { pcSecuritySchema } from './pc-security';
import { SessionPayModeValues, macAddressSchema, pcBackgroundSchema } from './ws-events';
import { PC_THEMES, pcThemeOptionsSchema } from './pc-themes';
import { GAME_PATH_RE } from './game-path';
// --- Auth ---
export const adminLoginSchema = z.object({
  login: z.string().trim().min(3).max(64),
  password: z.string().min(8).max(128),
});
export type AdminLoginInput = z.infer<typeof adminLoginSchema>;

// --- Club ---
export const updateClubSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    address: z.string().trim().max(255).nullable(),
    timezone: z.string().trim().min(1).max(64),
    /** Agent texnik rejimi PIN'i (4–8 raqam); null — o'chirish */
    agentPin: z
      .string()
      .regex(/^\d{4,8}$/, "PIN 4–8 ta raqamdan iborat bo'lishi kerak")
      .nullable(),
    /** Kompyuter ekrani foni; null — standart */
    pcBackground: pcBackgroundSchema.nullable(),
    /** Kompyuter ekrani shabloni; null — neon */
    pcTheme: z.enum(PC_THEMES).nullable(),
    pcThemeOptions: pcThemeOptionsSchema.nullable(),
    /** Mini App broni depoziti: necha daqiqalik narx (0 — depozitsiz) */
    bookingDepositMinutes: z.number().int().min(0).max(240),
    /** Keshbek, bazis punkt (500 = 5%), 0–5000 */
    cashbackBps: z.number().int().min(0).max(5000),
    /** Tug'ilgan kun bonusi, tiyin satri (0 — o'chiq) */
    birthdayBonus: nonNegativeTiyinSchema,
    /** Egasi va administratorlar uchun 2FA majburiy */
    require2fa: z.boolean(),
    /** Naqd summani yaxlitlash qadami, tiyin: 0, 100/500/1000 so'm */
    cashRounding: z
      .enum(CASH_ROUNDING_STEPS.map(String) as [string, ...string[]])
      .transform((v) => BigInt(v)),
    /** Doimiy mijoz chegirmasi: [{hours, pct}] (bo'sh — o'chiq) */
    discountTiers: discountTiersSchema,
    /** Mijoz kompyuterlari xavfsizlik siyosati */
    pcSecurity: pcSecuritySchema,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarishi kerak");
export type UpdateClubInput = z.infer<typeof updateClubSchema>;

/** Zal xaritasi o'lchami (katak) */
export const HALL_MAP_COLS = 24;
export const HALL_MAP_ROWS = 14;

// --- Zone ---
export const createZoneSchema = z.object({
  name: z.string().trim().min(1).max(64),
});
export type CreateZoneInput = z.infer<typeof createZoneSchema>;
export const updateZoneSchema = createZoneSchema;
export type UpdateZoneInput = CreateZoneInput;

// --- Tariff ---
const minuteOfDay = z.number().int().min(0).max(1439);

const tariffFields = z.object({
  zoneId: z.uuid(),
  name: z.string().trim().min(1).max(64),
  pricePerHour: positiveTiyinSchema,
  activeFromMin: minuteOfDay.nullable().optional(),
  activeToMin: minuteOfDay.nullable().optional(),
  /** Hafta kunlari bitmaskasi (Du=1 … Ya=64); null — har kuni */
  weekdays: weekdaysMaskSchema.nullable().optional(),
  isActive: z.boolean().optional(),
});

const windowBothOrNone = (v: { activeFromMin?: number | null; activeToMin?: number | null }) =>
  (v.activeFromMin == null) === (v.activeToMin == null);
const windowMessage =
  "activeFromMin va activeToMin birga berilishi yoki ikkalasi bo'sh bo'lishi kerak";

export const createTariffSchema = tariffFields.refine(windowBothOrNone, windowMessage);
export type CreateTariffInput = z.infer<typeof createTariffSchema>;

export const updateTariffSchema = tariffFields
  .omit({ zoneId: true })
  .partial()
  .refine(windowBothOrNone, windowMessage);
export type UpdateTariffInput = z.infer<typeof updateTariffSchema>;

// --- Paketlar ("3 soat", "Tungi") ---
const packageFields = z.object({
  zoneId: z.uuid(),
  name: z.string().trim().min(1).max(64),
  price: positiveTiyinSchema,
  /** Davomiylik, daqiqa (30 daqiqa – 24 soat) */
  durationMin: z
    .number()
    .int()
    .min(30)
    .max(24 * 60)
    .nullable()
    .optional(),
  /** Yoki aniq tugash vaqti (klub vaqtida, sutka boshidan daqiqa) */
  endsAtMin: minuteOfDay.nullable().optional(),
  /** Qachon boshlash mumkin; ikkalasi bo'sh — istalgan vaqt */
  availableFromMin: minuteOfDay.nullable().optional(),
  availableToMin: minuteOfDay.nullable().optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});
const packageWindow = (v: { availableFromMin?: number | null; availableToMin?: number | null }) =>
  (v.availableFromMin == null) === (v.availableToMin == null);
const packageWindowMessage =
  "availableFromMin va availableToMin birga berilishi yoki ikkalasi bo'sh bo'lishi kerak";

export const createPackageSchema = packageFields
  .refine(
    (v) => (v.durationMin == null) !== (v.endsAtMin == null),
    'Davomiylik (durationMin) yoki tugash vaqtidan (endsAtMin) aynan bittasini kiriting',
  )
  .refine(packageWindow, packageWindowMessage);
export type CreatePackageInput = z.infer<typeof createPackageSchema>;

export const updatePackageSchema = packageFields
  .omit({ zoneId: true })
  .partial()
  .refine(
    (v) => !(v.durationMin != null && v.endsAtMin != null),
    'Davomiylik yoki tugash vaqtidan faqat bittasi',
  )
  .refine(packageWindow, packageWindowMessage)
  .refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarishi kerak");
export type UpdatePackageInput = z.infer<typeof updatePackageSchema>;

// --- PC ---
export const createPcSchema = z.object({
  zoneId: z.uuid(),
  number: z.number().int().min(1).max(9999),
});
export type CreatePcInput = z.infer<typeof createPcSchema>;

export const updatePcSchema = z
  .object({
    zoneId: z.uuid(),
    number: z.number().int().min(1).max(9999),
    /** Faqat texnik rejimga o'tkazish/chiqarish. OFFLINE/IDLE/IN_USE'ni tizim boshqaradi. */
    maintenance: z.boolean(),
    /** Wake-on-LAN uchun tarmoq kartasi MAC manzili (agent ham yuboradi); null — o'chirish */
    macAddress: macAddressSchema.nullable(),
    /** Zal xaritasidagi katak; ikkalasi null — xaritadan olib tashlash */
    mapX: z
      .number()
      .int()
      .min(0)
      .max(HALL_MAP_COLS - 1)
      .nullable(),
    mapY: z
      .number()
      .int()
      .min(0)
      .max(HALL_MAP_ROWS - 1)
      .nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarishi kerak")
  .refine((v) => (v.mapX === undefined) === (v.mapY === undefined), 'mapX va mapY birga beriladi')
  .refine((v) => (v.mapX === null) === (v.mapY === null), 'mapX va mapY ikkalasi null yoki son');
export type UpdatePcInput = z.infer<typeof updatePcSchema>;

// --- Pagination ---
export const ledgerQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  /** Oldingi sahifaning oxirgi yozuvi id'si */
  cursor: z.uuid().optional(),
});
export type LedgerQuery = z.infer<typeof ledgerQuerySchema>;

// --- Session (Mini App) ---
export const startSessionSchema = z.object({
  /** QR'dan olingan token (startapp=pc_<token> dagi <token>) */
  token: z.string().min(16).max(64),
  /** Paket bilan boshlash (narx darhol hamyondan); bo'sh — daqiqalik tarif */
  packageId: z.uuid().optional(),
});
export type StartSessionInput = z.infer<typeof startSessionSchema>;

export const sessionHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type SessionHistoryQuery = z.infer<typeof sessionHistoryQuerySchema>;

// --- Mijoz profili (Mini App) ---
/** `Telegram.WebApp.requestContact()` javobidagi imzolangan `response` satri */
export const submitContactSchema = z.object({
  response: z.string().min(10).max(4096),
});
export type SubmitContactInput = z.infer<typeof submitContactSchema>;

// --- Agent (Windows) ---
/** Admin paneldagi PC amallari: qulflash, (sessiyasiz) ochish, qayta yuklash, o'chirish, yoqish (WoL) */
export const PcCommandValues = ['lock', 'unlock', 'reboot', 'shutdown', 'wake'] as const;
export const pcCommandSchema = z
  .object({
    action: z.enum(PcCommandValues),
    /** `unlock` (sessiyasiz ochish — bepul vaqt) uchun majburiy, audit'ga yoziladi */
    reason: actionReason.optional(),
    /** `shutdown`/`reboot` uchun: band PC'da ham — avval faol sessiya yopiladi, keyin amal bajariladi */
    force: z.boolean().optional(),
  })
  .refine((v) => v.action !== 'unlock' || !!v.reason, {
    message: 'Sessiyasiz ochish sababini yozing',
    path: ['reason'],
  });
export type PcCommandInput = z.infer<typeof pcCommandSchema>;

/** Ro'yxatdan o'tish kodi alifbosi: o'xshash belgilar (0/O, 1/I/L) yo'q */
export const AGENT_PAIRING_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const AGENT_PAIRING_CODE_LENGTH = 8;

export const agentPairSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{8}$/, "Kod 8 ta belgidan iborat bo'lishi kerak"),
  hostname: z.string().trim().max(128).optional(),
});
export type AgentPairInput = z.infer<typeof agentPairSchema>;

// --- Naqd sessiya va kassa smenasi ---
/** Admin PC'ni naqd to'laydigan mijoz uchun ochadi */
export const openCashSessionSchema = z
  .object({
    /** Oldindan kelishilgan daqiqalar (tugagach qulf); bo'sh — "Chiqish"gacha */
    prepaidMinutes: z
      .number()
      .int()
      .min(1)
      .max(24 * 60)
      .optional(),
    /** Mijoz bergan summa (tiyin): daqiqalar tarif bo'yicha hisoblanadi */
    prepaidAmount: positiveTiyinSchema.optional(),
    /** Paket: narxi naqd olinadi, paket tugagach qulf */
    packageId: z.uuid().optional(),
    /** Band qilingan PC'ni shu bron egasi uchun ochish */
    bookingId: z.uuid().optional(),
  })
  .refine(
    (v) =>
      [v.prepaidMinutes, v.prepaidAmount, v.packageId].filter((x) => x !== undefined).length <= 1,
    'Daqiqa, summa yoki paketdan faqat bittasini tanlang',
  );
export type OpenCashSessionInput = z.infer<typeof openCashSessionSchema>;

/** Bepul (cheksiz) sessiya: har daqiqa 0 so'm, xodim yopguncha — sabab majburiy */
export const openFreeSessionSchema = z.object({ reason: actionReason });
export type OpenFreeSessionInput = z.infer<typeof openFreeSessionSchema>;

// --- Faol sessiya amallari (xodim) ---
/** Naqd sessiyaga vaqt qo'shish: daqiqa yoki mijoz bergan summa (tarif bo'yicha daqiqaga) */
export const sessionAddTimeSchema = z
  .object({
    minutes: z
      .number()
      .int()
      .min(1)
      .max(24 * 60)
      .optional(),
    amount: positiveTiyinSchema.optional(),
    requestId: z.uuid().optional(),
  })
  .refine(
    (v) => (v.minutes === undefined) !== (v.amount === undefined),
    'Daqiqa yoki summa (bittasi)',
  );
export type SessionAddTimeInput = z.infer<typeof sessionAddTimeSchema>;

/** Bepul daqiqalar (shu daqiqalar uchun pul yechilmaydi) — sabab majburiy */
export const sessionFreeTimeSchema = z.object({
  minutes: z.number().int().min(1).max(600),
  reason: actionReason,
});
export type SessionFreeTimeInput = z.infer<typeof sessionFreeTimeSchema>;

/** Qo'shimcha to'lov (jarima: buzilgan jihoz va h.k.) — sessiya summasiga qo'shiladi */
export const sessionPenaltySchema = z.object({
  amount: positiveTiyinSchema.refine(
    (amount) => amount <= 100_000_000n,
    'Jarima 1 000 000 so‘mdan oshmasin',
  ),
  reason: actionReason,
  requestId: z.uuid().optional(),
});
export type SessionPenaltyInput = z.infer<typeof sessionPenaltySchema>;

/** Nolga ham ruxsat: naqd summa (tiyin) satri */
const cashTiyinSchema = z
  .string()
  .regex(/^(0|[1-9]\d{0,15})$/, "Summa butun son (tiyin) satri bo'lishi kerak")
  .transform((v) => BigInt(v));

export const openShiftSchema = z.object({
  openingCash: cashTiyinSchema.default(0n),
});
export type OpenShiftInput = z.infer<typeof openShiftSchema>;

export const closeShiftSchema = z.object({
  countedCash: cashTiyinSchema,
  note: z.string().trim().max(500).optional(),
});
export type CloseShiftInput = z.infer<typeof closeShiftSchema>;

/** Kassadan pul olish / kassaga qo'shish (sabab majburiy) */
export const cashMovementSchema = z.object({
  amount: positiveTiyinSchema,
  reason: actionReason,
});
export type CashMovementInput = z.infer<typeof cashMovementSchema>;

/** Mijoz hamyonini qo'lda tuzatish: + qaytarish/kompensatsiya, − ushlab qolish */
export const customerAdjustSchema = z.object({
  amount: z
    .string()
    .regex(/^-?[1-9]\d{0,15}$/, "Summa noldan farqli butun son (tiyin) satri bo'lishi kerak")
    .transform((v) => BigInt(v)),
  reason: actionReason,
  /** Takror bosishdan himoya */
  requestId: z.uuid(),
});
export type CustomerAdjustInput = z.infer<typeof customerAdjustSchema>;

/** Boshqa dasturdan (PanCafe, ClubTimer) mijozlarni import qilish: telefon, ism, balans (tiyin) */
export const CUSTOMER_IMPORT_MAX_ROWS = 5000;
export const customerImportSchema = z.object({
  rows: z
    .array(
      z.object({
        phone: z.string().regex(/^\+998\d{9}$/, 'Telefon +998XXXXXXXXX formatida'),
        name: z.string().trim().max(64).optional(),
        /** Eski dasturdagi balans, tiyin (0 — balanssiz) */
        balance: z
          .string()
          .regex(/^(0|[1-9]\d{0,13})$/)
          .transform((v) => BigInt(v))
          .optional(),
      }),
    )
    .min(1)
    .max(CUSTOMER_IMPORT_MAX_ROWS)
    .refine(
      (rows) => new Set(rows.map((r) => r.phone)).size === rows.length,
      'Telefonlar takrorlanmasin',
    ),
  /** Qayta yuborilsa balans ikki marta qo'shilmaydi */
  requestId: z.uuid(),
  /** Manba (audit uchun): PanCafe, ClubTimer, boshqa */
  source: z.string().trim().max(40).optional(),
});
export type CustomerImportInput = z.infer<typeof customerImportSchema>;

// --- O'yinlar katalogi ---
/**
 * Bundan kichik (eni va bo'yi) yuklangan o'yin rasmi — dastur ikonkasi: kartada xira chiqadi.
 * Admin ogohlantiriladi, rasmlar agenti uni topilgan muqovaga almashtiradi.
 */
export const GAME_ICON_TINY_PX = 200;
const gameFields = z.object({
  name: z.string().trim().min(1).max(80),
  /** Windows'dagi to'liq yo'l: C:\Games\...\game.exe yoki D:\...\start.bat */
  exePath: z
    .string()
    .trim()
    .min(4)
    .max(260)
    .regex(GAME_PATH_RE, "To'liq .exe, .bat yoki .cmd yo'li kerak, masalan C:\\Games\\cs2.exe"),
  args: z.string().trim().max(500).nullable().optional(),
  /** Tashqi URL yoki yuklangan rasm (`asset:<uuid>`) */
  iconUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v.startsWith('asset:') || /^https?:\/\//i.test(v), {
      message: "To'g'ri havola (http...) yoki yuklangan rasm bo'lishi kerak",
    })
    .nullable()
    .optional(),
  /** Launcher guruhi (masalan "Shooter"); null — "Boshqa" */
  groupName: z.string().trim().min(1).max(40).nullable().optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  isActive: z.boolean().optional(),
});
export const createGameSchema = gameFields;
export type CreateGameInput = z.infer<typeof createGameSchema>;
export const updateGameSchema = gameFields
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarishi kerak");
export type UpdateGameInput = z.infer<typeof updateGameSchema>;

/**
 * Katalogni kompyuter skaneri bilan moslash: topilgan yangi o'yinlar qo'shiladi (rasm bilan),
 * kompyuterda topilmaganlar katalogdan o'chiriladi.
 */
export const gamesSyncSchema = z
  .object({
    add: z
      .array(gameFields.pick({ name: true, exePath: true, args: true, groupName: true }))
      .max(500),
    updates: z
      .array(z.object({ id: z.uuid(), exePath: gameFields.shape.exePath }))
      .max(500)
      .optional(),
    removeIds: z.array(z.uuid()).max(500),
  })
  .refine(
    (v) => v.add.length + (v.updates?.length ?? 0) + v.removeIds.length > 0,
    "Kamida bitta o'zgarish kerak",
  );
export type GamesSyncInput = z.infer<typeof gamesSyncSchema>;

// --- Menyu ---
const menuCategoryFields = z.object({
  name: z.string().trim().min(1).max(64),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  isActive: z.boolean().optional(),
});
export const createMenuCategorySchema = menuCategoryFields;
export type CreateMenuCategoryInput = z.infer<typeof createMenuCategorySchema>;
export const updateMenuCategorySchema = menuCategoryFields
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarishi kerak");
export type UpdateMenuCategoryInput = z.infer<typeof updateMenuCategorySchema>;

/** Combo tarkibi: 2–10 xil oddiy mahsulot */
export const comboComponentsSchema = z
  .array(z.object({ itemId: z.uuid(), qty: z.number().int().min(1).max(10) }))
  .min(2, 'Combo kamida 2 xil mahsulotdan iborat')
  .max(10)
  .refine((v) => new Set(v.map((c) => c.itemId)).size === v.length, 'Mahsulot takrorlanmasin');
const menuItemFields = z.object({
  categoryId: z.uuid(),
  name: z.string().trim().min(1).max(80),
  price: positiveTiyinSchema,
  /** Tashqi https havola yoki yuklangan rasm (`asset:<uuid>`, `POST .../items/:id/photo`) */
  photoUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v.startsWith('asset:') || /^https?:\/\//i.test(v), {
      message: 'Rasm havolasi http(s):// bilan boshlanishi kerak yoki rasmni fayldan yuklang',
    })
    .nullable()
    .optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  isActive: z.boolean().optional(),
  /** "Kam qoldi" chegarasi; null — ogohlantirishsiz */
  lowStockAt: z.number().int().min(0).max(100_000).nullable().optional(),
  /** Combo tarkibi; null — oddiy mahsulot */
  components: comboComponentsSchema.nullable().optional(),
});
export const createMenuItemSchema = menuItemFields.extend({
  /** Boshlang'ich qoldiq (ombor hisobi yoqiladi); bo'sh — hisoblanmaydi. Combo'da berilmaydi. */
  stock: z.number().int().min(0).max(100_000).nullable().optional(),
});
export type CreateMenuItemInput = z.infer<typeof createMenuItemSchema>;
export const updateMenuItemSchema = menuItemFields
  .extend({
    /** Ombor hisobini yoqish (qoldiq 0 dan) yoki o'chirish; miqdor — faqat `stock` harakati bilan */
    trackStock: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarishi kerak");
export type UpdateMenuItemInput = z.infer<typeof updateMenuItemSchema>;

// --- Ombor ---
export const StockMoveReasonValues = ['RECEIPT', 'ADJUST'] as const;
export const stockMoveSchema = z
  .object({
    /** + kirim / ± tuzatish, dona */
    delta: z
      .number()
      .int()
      .min(-100_000)
      .max(100_000)
      .refine((v) => v !== 0, "0 bo'lmasin"),
    reason: z.enum(StockMoveReasonValues),
    /** Tuzatish (ADJUST) uchun majburiy izoh */
    note: z.string().trim().max(200).optional(),
  })
  .refine((v) => v.reason !== 'RECEIPT' || v.delta > 0, 'Kirim musbat bo‘lishi kerak')
  .refine((v) => v.reason !== 'ADJUST' || (v.note?.length ?? 0) >= 3, {
    message: 'Tuzatish sababini yozing',
    path: ['note'],
  });
export type StockMoveInput = z.infer<typeof stockMoveSchema>;
export const stockMovementsQuerySchema = z.object({
  itemId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type StockMovementsQuery = z.infer<typeof stockMovementsQuerySchema>;

// --- Buyurtmalar ---
export const OrderStatusValues = ['NEW', 'ACCEPTED', 'DELIVERED', 'CANCELLED'] as const;
export const OrderPayMethodValues = ['WALLET', 'CASH'] as const;

export const ordersQuerySchema = z.object({
  status: z.enum(OrderStatusValues).optional(),
  /** Faqat shu sessiya buyurtmalari (ommaviy yopishdagi ro'yxat) */
  sessionId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type OrdersQuery = z.infer<typeof ordersQuerySchema>;

/** Mini App «Buyurtmalarim» */
export const myOrdersQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type MyOrdersQuery = z.infer<typeof myOrdersQuerySchema>;

export const OrderActionValues = ['accept', 'deliver', 'pay', 'cancel'] as const;
export const orderActionSchema = z
  .object({
    action: z.enum(OrderActionValues),
    /** cancel uchun majburiy */
    reason: z.string().trim().max(200).optional(),
  })
  .refine((v) => v.action !== 'cancel' || (v.reason?.length ?? 0) >= 3, {
    message: 'Bekor qilish sababini yozing',
    path: ['reason'],
  });
export type OrderActionInput = z.infer<typeof orderActionSchema>;

// --- Kassir: mijoz qidirish va naqd to'ldirish ---
export const customerSearchQuerySchema = z.object({
  /** Telefon raqami (yoki uning oxirgi raqamlari), Telegram ID yoki ism */
  q: z.string().trim().min(2).max(64),
});
export type CustomerSearchQuery = z.infer<typeof customerSearchQuerySchema>;

export const cashTopupSchema = z.object({
  amount: positiveTiyinSchema,
  /** Mijoz tomonidan yaratiladigan UUID: takroriy bosishda ikkinchi to'ldirish bo'lmaydi */
  requestId: z.uuid(),
});
export type CashTopupInput = z.infer<typeof cashTopupSchema>;

// --- Admin: sessiyalar va hisobotlar ---
export const SessionStatusValues = ['ACTIVE', 'ENDED', 'FORCE_ENDED'] as const;

/** Sana klub vaqt mintaqasida: YYYY-MM-DD */
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Sana YYYY-MM-DD formatida');

export const adminSessionsQuerySchema = z.object({
  status: z.enum(SessionStatusValues).optional(),
  payMode: z.enum(SessionPayModeValues).optional(),
  from: dateOnly.optional(),
  to: dateOnly.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Oldingi sahifaning oxirgi sessiyasi id'si */
  cursor: z.uuid().optional(),
});
export type AdminSessionsQuery = z.infer<typeof adminSessionsQuerySchema>;

export const reportQuerySchema = z
  .object({ from: dateOnly, to: dateOnly })
  .refine((v) => v.from <= v.to, { message: "'from' 'to'dan keyin bo'lmasligi kerak" })
  .refine((v) => Date.parse(v.to) - Date.parse(v.from) <= 366 * 86_400_000, {
    message: 'Oraliq 1 yildan oshmasligi kerak',
  });
export type ReportQuery = z.infer<typeof reportQuerySchema>;

// --- Onlayn to'ldirish (Mini App) ---
export const OnlineProviderValues = ['CLICK', 'PAYME'] as const;
export type OnlineProvider = (typeof OnlineProviderValues)[number];

export const createPaymentSchema = z.object({
  provider: z.enum(OnlineProviderValues),
  amount: positiveTiyinSchema,
});
export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;

// --- Admin panel joylashuvi (xodim bo'yicha) ---
const layoutIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,63}$/);
/** Bitta sahifa: bloklar tartibi, kengligi (12 ustunli to'rda 3–12) va yashirilganlari */
export const pageLayoutSchema = z.object({
  order: z.array(layoutIdSchema).max(50),
  spans: z.record(layoutIdSchema, z.number().int().min(3).max(12)),
  hidden: z.array(layoutIdSchema).max(50),
});
export type PageLayout = z.infer<typeof pageLayoutSchema>;
export const uiLayoutSchema = z
  .record(layoutIdSchema, pageLayoutSchema)
  .refine((v) => Object.keys(v).length <= 20, "Juda ko'p sahifa");
export type UiLayout = z.infer<typeof uiLayoutSchema>;

// --- Xodimlar (faqat klub egasi boshqaradi) ---
/** Panel orqali beriladigan rollar (OWNER — faqat klub yaratilganda) */
export const AssignableStaffRoleValues = ['ADMIN', 'CASHIER'] as const;
const staffPasswordSchema = z.string().min(8, 'Parol kamida 8 belgi').max(128);
export const createStaffSchema = z.object({
  login: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .regex(/^[A-Za-z0-9._-]+$/, 'Login faqat lotin harflari, raqam va . _ - belgilaridan'),
  password: staffPasswordSchema,
  firstName: z.string().trim().min(1).max(64),
  role: z.enum(AssignableStaffRoleValues),
});
export type CreateStaffInput = z.infer<typeof createStaffSchema>;
export const updateStaffSchema = z
  .object({
    role: z.enum(AssignableStaffRoleValues),
    firstName: z.string().trim().min(1).max(64),
    /** Yangi parol (eski parol kerak emas — egasi tiklaydi) */
    password: staffPasswordSchema,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarishi kerak");
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;
