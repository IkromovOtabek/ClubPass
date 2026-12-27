import { z } from 'zod';
import { pcSecuritySchema } from './pc-security';

/** WebSocket hodisalari (PLAN.md, 9-bo'lim). Nomlar va payload sxemalari faqat shu yerda. */
export const WsNamespace = {
  Agent: '/agent',
  Admin: '/admin',
} as const;

export const ServerToAgentEvent = {
  /** Ulanish tasdiqlangach: PC ma'lumoti */
  Ready: 'agent.ready',
  /** Klub sozlamasi o'zgardi (masalan, texnik rejim PIN'i) */
  Config: 'agent.config',
  QrToken: 'qr.token',
  SessionStart: 'session.start',
  SessionTick: 'session.tick',
  SessionWarning: 'session.warning',
  SessionEnd: 'session.end',
  PcLock: 'pc.lock',
  PcUnlock: 'pc.unlock',
  PcReboot: 'pc.reboot',
  /** Kompyuterni o'chirish (band bo'lmasa) */
  PcShutdown: 'pc.shutdown',
  /** Shu tarmoqdagi boshqa PC'ni uyg'otish: agent Wake-on-LAN paketini yuboradi */
  PcWake: 'pc.wake',
  /** O'yinlar yoki menyu o'zgardi — agent `catalog.get` bilan qayta oladi */
  CatalogUpdated: 'catalog.updated',
  /** Shu PC'dagi buyurtma holati o'zgardi */
  OrderUpdated: 'order.updated',
  /** Mahalliy tarmoqni skanerlash (LanScanRequestPayload) — javob `agent.lanScanResult` */
  PcLanScan: 'pc.lanScan',
  /** Xodim javobi (ChatMessageView) — ekranda ko'rsatiladi */
  ChatMessage: 'chat.message',
  /** Foydalanuvchi sessiyasidagi jarayonni yopish (PcKillProcessPayload) */
  PcKillProcess: 'pc.killProcess',
  /** Ekran rasmi so'rovi (PcScreenshotPayload) — javob `agent.screenshot` */
  PcScreenshot: 'pc.screenshot',
  /** O'rnatilgan o'yinlarni skanerlash so'rovi (PcScanGamesPayload) — javob `agent.gamesScanResult` */
  PcScanGames: 'pc.scanGames',
  PcBrowseFiles: 'pc.browseFiles',
  /** Kameraga ulanib ko'rish (CameraProbeRequestPayload) — javob `agent.cameraProbeResult` */
  CameraProbe: 'camera.probe',
  /** Tarmoqdagi ONVIF kameralarni qidirish (CameraDiscoverRequestPayload) — javob `agent.cameraDiscoverResult` */
  CameraDiscover: 'camera.discover',
  /** Kamera oqimini media serverga uzatish yoki ijarasini uzaytirish (CameraStreamPayload) */
  CameraStream: 'camera.stream',
  /** Kamera oqimini to'xtatish (CameraStreamStopPayload) */
  CameraStreamStop: 'camera.streamStop',
  /** Agentni yangi versiyaga yangilash (PcAgentUpdatePayload) — holat `agent.updateStatus` bilan */
  PcAgentUpdate: 'pc.agentUpdate',
  /** Ekranni media serverga uzatish yoki ijarasini uzaytirish (PcScreenStreamPayload) */
  PcScreenStream: 'pc.screenStream',
  /** Ekran oqimini to'xtatish */
  PcScreenStop: 'pc.screenStop',
  /** Sichqoncha/klaviatura hodisalari (PcInputPayload) — faqat boshqaruv ruxsati bilan */
  PcInput: 'pc.input',
} as const;

export const AgentToServerEvent = {
  Hello: 'agent.hello',
  Heartbeat: 'agent.heartbeat',
  /** Kompyuter holati (har daqiqada): disk, harorat, sichqoncha/klaviatura, MAC */
  Health: 'agent.health',
  SessionEndRequest: 'session.endRequest',
  /** ack: CatalogPayload */
  CatalogGet: 'catalog.get',
  /** ack: { ok: true, order } | { ok: false, error } */
  OrderCreate: 'order.create',
  /** Kompyuter ma'lumoti (DeviceInfo): har ulanishda — nom, IP, ulanish turi, apparat */
  Info: 'agent.info',
  /** LAN skaneri natijasi (LanScanResultPayload) */
  LanScanResult: 'agent.lanScanResult',
  /** Qulf ekranida kassir bergan bir martalik kod (AgentCodeLoginPayload); ack: { ok, error? } */
  CodeLogin: 'session.codeLogin',
  /** Xodimga xabar yoki "admin chaqirish" (AgentChatSendPayload); ack: { ok, messages } */
  ChatSend: 'chat.send',
  /** Suhbat tarixi; ack: { ok, messages: ChatMessageView[] } */
  ChatHistory: 'chat.history',
  /** Har daqiqada: foydalanuvchi sessiyasida ishlayotgan dasturlar (AgentAppUsagePayload) */
  AppUsage: 'agent.appUsage',
  /** Ekran rasmi (AgentScreenshotPayload) — `pc.screenshot` javobi */
  Screenshot: 'agent.screenshot',
  /** O'rnatilgan o'yinlar ro'yxati (GamesScanResultPayload) — `pc.scanGames` javobi */
  GamesScanResult: 'agent.gamesScanResult',
  FileList: 'agent.fileList',
  /** Kamera tekshiruvi natijasi (CameraProbeResultPayload) */
  CameraProbeResult: 'agent.cameraProbeResult',
  /** Topilgan kameralar (CameraDiscoverResultPayload) */
  CameraDiscoverResult: 'agent.cameraDiscoverResult',
  /** Kamera oqimi holati (CameraStatusPayload) */
  CameraStatus: 'agent.cameraStatus',
  /** Yangilanish holati (AgentUpdateStatusPayload) — `pc.agentUpdate` javobi */
  UpdateStatus: 'agent.updateStatus',
  /** Ekran oqimi holati (AgentScreenStatusPayload) */
  ScreenStatus: 'agent.screenStatus',
} as const;

export const ServerToAdminEvent = {
  /** Faqat tanlangan klubning Desktop ilovasi. ACK true — UDP yuborildi. */
  DesktopWake: 'desktop.wake',
  PcStatus: 'pc.status',
  /** PC nosozliklari o'zgardi */
  PcHealth: 'pc.health',
  SessionUpdated: 'session.updated',
  OrderUpdated: 'order.updated',
  /** Yangi yoki o'zgargan ulanish so'rovi (EnrollmentChangedPayload) */
  PcEnrollment: 'pc.enrollment',
  /** LAN skaneri tugadi (LanUpdatedPayload) */
  LanUpdated: 'lan.updated',
  /** Kompyuter ma'lumoti yangilandi (apparat o'zgargan bo'lishi mumkin) — { pcId, clubId } */
  PcInfo: 'pc.info',
  /** Chatda yangi xabar (ChatUpdatedPayload) */
  ChatUpdated: 'chat.updated',
  /** Kamera oqimi holati o'zgardi (CameraStatusChangedPayload) */
  CameraStatus: 'camera.status',
  /** Ekran oqimi holati (ScreenStatusChangedPayload) */
  ScreenStatus: 'screen.status',
} as const;

/** Admin panel → server (admin WS) */
export const AdminToServerEvent = {
  /** Masofadan boshqarish: sichqoncha/klaviatura (ScreenInputPayload) */
  ScreenInput: 'screen.input',
} as const;

export type ServerToAgentEventName = (typeof ServerToAgentEvent)[keyof typeof ServerToAgentEvent];
export type AgentToServerEventName = (typeof AgentToServerEvent)[keyof typeof AgentToServerEvent];
export type ServerToAdminEventName = (typeof ServerToAdminEvent)[keyof typeof ServerToAdminEvent];

/** Agent heartbeat oralig'i (soniya) */
export const AGENT_HEARTBEAT_SEC = 15;

export const PcStatusValues = ['OFFLINE', 'IDLE', 'IN_USE', 'MAINTENANCE'] as const;
export type PcStatusValue = (typeof PcStatusValues)[number];

export const SessionEndReason = {
  UserRequest: 'USER_REQUEST',
  AgentRequest: 'AGENT_REQUEST',
  NoBalance: 'NO_BALANCE',
  /** Naqd sessiyaning oldindan kelishilgan vaqti tugadi */
  PrepaidOver: 'PREPAID_OVER',
  AgentOffline: 'AGENT_OFFLINE',
  ClubBlocked: 'CLUB_BLOCKED',
  Admin: 'ADMIN',
} as const;
export type SessionEndReasonValue = (typeof SessionEndReason)[keyof typeof SessionEndReason];

const isoDate = z.iso.datetime();
/** Pul — tiyin, raqamli satr */
const money = z.string().regex(/^-?\d+$/);

// --- Server → Agent ---
/**
 * Texnik rejim PIN'i (agent offline ham tekshira olishi uchun):
 * PBKDF2-HMAC-SHA256(utf8(pin), hex→bytes(salt), iterations, 32 bayt) hex === hash.
 */
export const agentPinSchema = z.object({
  salt: z.string().regex(/^[0-9a-f]+$/),
  iterations: z.number().int().positive(),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
});
export type AgentPin = z.infer<typeof agentPinSchema>;

/** Kompyuter ekrani uchun tayyor fonlar (birinchisi — standart) */
export const PC_BACKGROUND_PRESETS = ['neon', 'aurora', 'midnight', 'sunset', 'grid'] as const;
export type PcBackgroundPreset = (typeof PC_BACKGROUND_PRESETS)[number];
/** Yuklangan fon: `asset:<uuid>` — rasm `GET /assets/<uuid>` manzilida (agent server manziliga qo'shadi) */
export const ASSET_BACKGROUND_PREFIX = 'asset:';
export function backgroundAssetId(v: string | null | undefined): string | null {
  return v && v.startsWith(ASSET_BACKGROUND_PREFIX)
    ? v.slice(ASSET_BACKGROUND_PREFIX.length)
    : null;
}

/** Fon: tayyor fon kaliti, yuklangan rasm (asset:<uuid>) yoki https rasm havolasi */
export const pcBackgroundSchema = z.union([
  z.enum(PC_BACKGROUND_PRESETS),
  z.string().regex(/^asset:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
  z
    .string()
    .trim()
    .max(500)
    .regex(/^https:\/\/\S+$/, 'Rasm havolasi https:// bilan boshlanishi kerak'),
]);

export const agentConfigSchema = z.object({
  /** null — PIN o'rnatilmagan (texnik rejimga faqat admin paneldan) */
  adminPin: agentPinSchema.nullable(),
  /** Ekran foni (pcBackgroundSchema); null/yo'q — standart */
  background: z.string().nullable().optional(),
  /** Ekran shabloni (PC_THEMES); null/yo'q — neon. Noma'lum qiymatni agent neon deb oladi */
  theme: z.string().nullable().optional(),
  /** Tema moslamalari (pcThemeOptionsSchema); null/yo'q — tema o'z holicha. Agent noto'g'risini e'tiborsiz qoldiradi */
  themeOptions: z.unknown().optional(),
  /** Taqiqlangan dasturlar (EXE nomi, `.exe`siz, kichik harf) — agent darhol yopadi */
  blockedApps: z.array(z.string()).optional(),
  /** Xavfsizlik siyosati; yo'q — o'zgarmagan (agent oldingisini saqlaydi) */
  pcSecurity: pcSecuritySchema.optional(),
  /** Internetsiz klub: qulf ekranida QR/ilova o'rniga darhol kod kiritish. Faqat `agent.ready`da keladi */
  offline: z.boolean().optional(),
});
export type AgentConfigPayload = z.infer<typeof agentConfigSchema>;

export const agentReadySchema = z.object({
  pcId: z.uuid(),
  number: z.number().int(),
  clubName: z.string(),
  zoneName: z.string(),
  status: z.enum(PcStatusValues),
  config: agentConfigSchema,
});
export type AgentReadyPayload = z.infer<typeof agentReadySchema>;

export const qrTokenSchema = z.object({
  token: z.string(),
  url: z.url(),
  expiresAt: isoDate,
});
export type QrTokenPayload = z.infer<typeof qrTokenSchema>;

/**
 * paidUntil imzosi: HMAC_SHA256(key = sha256(agentKey) hex, `${pcId}|${sessionId}|${paidUntilMs}`) hex.
 * Agent kalitini biladi, server faqat uning hash'ini saqlaydi — ikkalasi ham imzoni hisoblay oladi.
 */
export const SessionPayModeValues = ['WALLET', 'CASH'] as const;

export const sessionStartSchema = z.object({
  sessionId: z.uuid(),
  startedAt: isoDate,
  paidUntil: isoDate,
  /** WALLET — hamyon balansi; CASH — "0" */
  balance: money,
  pricePerMinute: money,
  /** QR — hamyondan, admin ochgan — naqd */
  payMode: z.enum(SessionPayModeValues),
  /** Shu paytgacha hisoblangan (naqdda — to'lanadigan) summa */
  totalCharged: money,
  prepaidMinutes: z.number().int().positive().nullable(),
  /** Naqd, summa bilan ochilgan: mijoz bergan summa (tiyin) */
  prepaidAmount: money.nullable().optional(),
  /** Paket bilan ochilgan bo'lsa — paket nomi (ekranda ko'rsatiladi) */
  packageName: z.string().nullable().optional(),
  signature: z.string(),
  /** Agent soat farqini hisoblashi uchun */
  serverTime: isoDate,
});
export type SessionStartPayload = z.infer<typeof sessionStartSchema>;

export const sessionTickSchema = z.object({
  sessionId: z.uuid(),
  paidUntil: isoDate,
  balance: money,
  totalCharged: money,
  /** Joriy daqiqa narxi — tarif sessiya o'rtasida almashsa yangilanadi */
  pricePerMinute: money.optional(),
  signature: z.string(),
  serverTime: isoDate,
});
export type SessionTickPayload = z.infer<typeof sessionTickSchema>;

export const sessionWarningSchema = z.object({
  sessionId: z.uuid(),
  minutesLeft: z.number().int().nonnegative(),
  balance: money,
});
export type SessionWarningPayload = z.infer<typeof sessionWarningSchema>;

export const sessionEndSchema = z.object({
  sessionId: z.uuid(),
  reason: z.string(),
});
export type SessionEndPayload = z.infer<typeof sessionEndSchema>;

/** `pc.lock`: maintenance=true — "texnik xizmat" ekrani (QR'siz) */
export const pcLockSchema = z.object({
  maintenance: z.boolean(),
  /** Sessiya pauzada: qulf, lekin PC band — QR/kod o'rniga "pauza" ekrani */
  paused: z.boolean().optional(),
});
export type PcLockPayload = z.infer<typeof pcLockSchema>;

/** Launcher va buyurtma oynasi uchun klub katalogi (`catalog.get` ack) */
export const catalogSchema = z.object({
  games: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      exePath: z.string(),
      args: z.string().nullable(),
      iconUrl: z.string().nullable(),
      /** Launcher guruhi; null — "Boshqa" */
      group: z.string().nullable().optional(),
    }),
  ),
  menu: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      items: z.array(
        z.object({
          id: z.uuid(),
          name: z.string(),
          price: money,
          photoUrl: z.string().nullable(),
        }),
      ),
    }),
  ),
  /** Klub yangiliklari (qulf ekrani uchun, 5 tagacha); eski agentlar e'tiborsiz qoldiradi */
  news: z
    .array(
      z.object({
        id: z.uuid(),
        title: z.string(),
        body: z.string(),
        imageUrl: z.string().nullable(),
      }),
    )
    .optional(),
  /**
   * Ekran bannerlari (karusel, tartib bo'yicha); eski agentlar e'tiborsiz qoldiradi.
   * GAME — `gameId` katalogdagi o'yin («O'ynash» uni ochadi); sarlavha/rasm server to'ldiradi.
   */
  banners: z
    .array(
      z.object({
        id: z.uuid(),
        kind: z.enum(['GAME', 'PROMO']),
        gameId: z.uuid().nullable(),
        title: z.string(),
        body: z.string().nullable(),
        buttonText: z.string().nullable(),
        imageUrl: z.string().nullable(),
        /** `asset:<uuid>` MP4 — bor bo'lsa slayd foni video (ovozsiz, takrorlanadi), matn ustida; eski agentlar rasmni ko'rsatadi */
        videoUrl: z.string().nullable().optional(),
        onLauncher: z.boolean(),
        onLock: z.boolean(),
      }),
    )
    .optional(),
  /** Slayd almashish oralig'i, soniya */
  bannerIntervalSec: z.number().int().positive().optional(),
});
export type CatalogPayload = z.infer<typeof catalogSchema>;
export type CatalogBanner = NonNullable<CatalogPayload['banners']>[number];

export const orderViewSchema = z.object({
  id: z.uuid(),
  pcId: z.uuid(),
  pcNumber: z.number().int(),
  clubId: z.uuid(),
  sessionId: z.uuid().nullable(),
  status: z.enum(['NEW', 'ACCEPTED', 'DELIVERED', 'CANCELLED']),
  payMethod: z.enum(['WALLET', 'CASH']),
  total: money,
  paid: z.boolean(),
  note: z.string().nullable(),
  cancelReason: z.string().nullable(),
  items: z.array(z.object({ name: z.string(), price: money, qty: z.number().int() })),
  /** Xodim (admin panel) yozgan; false — mijoz o'zi kompyuterdan */
  byStaff: z.boolean(),
  createdAt: isoDate,
});
export type OrderView = z.infer<typeof orderViewSchema>;

// --- Agent → Server ---
export const agentHelloSchema = z.object({
  version: z.string().max(32),
  hostname: z.string().max(128).optional(),
});
export type AgentHelloPayload = z.infer<typeof agentHelloSchema>;

// --- Kompyuter holati (nosozliklar) va Wake-on-LAN ---
/** MAC manzil: AA:BB:CC:DD:EE:FF (katta harf, ":" bilan saqlanadi) */
export const macAddressSchema = z
  .string()
  .trim()
  .regex(
    /^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/,
    "MAC manzil AA:BB:CC:DD:EE:FF ko'rinishida bo'lishi kerak",
  )
  .transform((v) => v.toUpperCase().replace(/-/g, ':'));

/** `agent.health` — agent har daqiqada yuboradi; bilmagan maydonini yubormaydi */
export const agentHealthSchema = z.object({
  macAddress: macAddressSchema.optional(),
  cpuTempC: z.number().min(-20).max(150).optional(),
  diskFreePct: z.number().min(0).max(100).optional(),
  ramUsedPct: z.number().min(0).max(100).optional(),
  mouse: z.boolean().optional(),
  keyboard: z.boolean().optional(),
  pingMs: z.number().int().min(0).max(60_000).optional(),
  /** Kirgan Windows foydalanuvchisi administrator va cheklovlar qo'llanmagan (himoyasiz) */
  adminSession: z.boolean().optional(),
});
export type AgentHealthPayload = z.infer<typeof agentHealthSchema>;

export const PcIssueValues = [
  'DISK_LOW',
  'CPU_HOT',
  'RAM_HIGH',
  'NO_MOUSE',
  'NO_KEYBOARD',
  'SLOW_NET',
  'ADMIN_SESSION',
] as const;
export type PcIssue = (typeof PcIssueValues)[number];

/** Holatdan nosozliklar ro'yxati (server va admin panel bir xil qoida bilan) */
export function pcIssues(h: Omit<AgentHealthPayload, 'macAddress'> | null | undefined): PcIssue[] {
  if (!h) return [];
  const out: PcIssue[] = [];
  if (h.diskFreePct !== undefined && h.diskFreePct < 10) out.push('DISK_LOW');
  if (h.cpuTempC !== undefined && h.cpuTempC >= 85) out.push('CPU_HOT');
  if (h.ramUsedPct !== undefined && h.ramUsedPct >= 95) out.push('RAM_HIGH');
  if (h.mouse === false) out.push('NO_MOUSE');
  if (h.keyboard === false) out.push('NO_KEYBOARD');
  if (h.pingMs !== undefined && h.pingMs >= 150) out.push('SLOW_NET');
  if (h.adminSession === true) out.push('ADMIN_SESSION');
  return out;
}

/** Admin'ga: PC holati va nosozliklari */
export const pcHealthSchema = z.object({
  pcId: z.uuid(),
  clubId: z.uuid(),
  health: agentHealthSchema.omit({ macAddress: true }),
  issues: z.array(z.enum(PcIssueValues)),
  at: isoDate,
});
export type PcHealthPayload = z.infer<typeof pcHealthSchema>;

/** `pc.wake` — relay agentga: shu MAC'ga magic packet yuborsin */
export const pcWakeSchema = z.object({ targetPcId: z.uuid(), mac: macAddressSchema });
export type PcWakePayload = z.infer<typeof pcWakeSchema>;
export const desktopWakeSchema = pcWakeSchema.extend({ clubId: z.uuid() });
export type DesktopWakePayload = z.infer<typeof desktopWakeSchema>;

export const sessionEndRequestSchema = z.object({ sessionId: z.uuid() });
export type SessionEndRequestPayload = z.infer<typeof sessionEndRequestSchema>;

export const orderCreateSchema = z.object({
  sessionId: z.uuid(),
  payMethod: z.enum(['WALLET', 'CASH']),
  items: z
    .array(z.object({ menuItemId: z.uuid(), qty: z.number().int().min(1).max(20) }))
    .min(1)
    .max(30),
  /** .NET agent bo'sh izohni null qilib yuboradi */
  note: z.string().trim().max(200).nullish(),
});
export type OrderCreatePayload = z.infer<typeof orderCreateSchema>;

/**
 * Admin: PC'dagi faol sessiya mijoziga buyurtma (`POST clubs/:clubId/pcs/:pcId/orders`).
 * To'lov sessiya turidan: hamyon sessiyasi — hamyondan, naqd/bepul — naqd (keyin "to'landi").
 */
export const staffOrderCreateSchema = orderCreateSchema.pick({ items: true, note: true });
export type StaffOrderCreateInput = z.infer<typeof staffOrderCreateSchema>;

/** Mini App «Buyurtmalarim»: klub nomi bilan */
export const myOrderSchema = orderViewSchema.extend({ clubName: z.string() });
export type MyOrderView = z.infer<typeof myOrderSchema>;

// --- Server → Admin ---
export const pcStatusSchema = z.object({
  pcId: z.uuid(),
  clubId: z.uuid(),
  status: z.enum(PcStatusValues),
  lastSeenAt: isoDate.nullable(),
  /** Agent hozir serverga ulanganmi (MAINTENANCE/IN_USE holatida ham uzilgan bo'lishi mumkin) */
  online: z.boolean().optional(),
});
export type PcStatusPayload = z.infer<typeof pcStatusSchema>;

export const sessionUpdatedSchema = z.object({
  sessionId: z.uuid(),
  pcId: z.uuid(),
  clubId: z.uuid(),
  /** Naqd sessiyada null */
  userId: z.uuid().nullable(),
  payMode: z.enum(SessionPayModeValues),
  status: z.enum(['ACTIVE', 'ENDED', 'FORCE_ENDED']),
  totalCharged: money,
  paidUntil: isoDate,
  endReason: z.string().nullable(),
  /** Pauzada bo'lsa — qachondan (billing to'xtagan, PC qulf) */
  pausedAt: isoDate.nullable().optional(),
});
export type SessionUpdatedPayload = z.infer<typeof sessionUpdatedSchema>;

/** Qulf ekranidagi 6 xonali kod */
export const agentCodeLoginSchema = z.object({
  code: z.string().regex(/^\d{6}$/, 'Kod 6 ta raqam'),
});
export type AgentCodeLoginPayload = z.infer<typeof agentCodeLoginSchema>;

/** Kompyuterdan xabar: matn yoki "admin chaqirish" (matnsiz ham bo'ladi) */
export const agentChatSendSchema = z
  .object({
    body: z.string().trim().max(1000).optional(),
    isCall: z.boolean().optional(),
  })
  .refine((v) => (v.body && v.body.length > 0) || v.isCall, 'Xabar bo‘sh');
export type AgentChatSendPayload = z.infer<typeof agentChatSendSchema>;

export interface ChatUpdatedPayload {
  clubId: string;
  threadId: string;
  /** "Admin chaqirish" — ovozli ogohlantirish */
  isCall: boolean;
  /** Chaqiruv kompyuterdan bo'lsa — uning raqami */
  pcNumber?: number | null;
}

// --- Dasturlar: taqiqlash, statistika, yopish ---

/** EXE nomini solishtirish uchun: yo'lsiz, `.exe`siz, kichik harf */
export function normalizeExeName(name: string): string {
  const base = name.trim().split(/[\\/]/).pop() ?? '';
  return base.replace(/\.exe$/i, '').toLowerCase();
}

/** Mijoz ekranidagi internet dasturlari guruhi (`Game.groupName`) */
export const INTERNET_GAME_GROUP = 'Internet';

/** Brauzerlar, launcherlar, messenjerlar — skanerdan qo'shilganda "Internet" guruhiga tushadi (normallashgan exe nomi) */
export const INTERNET_APP_EXES: ReadonlySet<string> = new Set([
  'chrome',
  'msedge',
  'firefox',
  'opera',
  'opera_gx',
  'browser',
  'brave',
  'vivaldi',
  'yandex',
  'steam',
  'epicgameslauncher',
  'battle.net',
  'battle.net launcher',
  'riotclientservices',
  'eadesktop',
  'origin',
  'ubisoftconnect',
  'upc',
  'galaxyclient',
  'discord',
  'telegram',
  'whatsapp',
  'skype',
  'zoom',
  'spotify',
]);

/** Skaner topgan dastur uchun tavsiya etilgan guruh (internet dasturi bo'lsa — "Internet") */
export function suggestGameGroup(exePath: string): string | null {
  return INTERNET_APP_EXES.has(normalizeExeName(exePath)) ? INTERNET_GAME_GROUP : null;
}

const exeNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[\w .+\-()]+$/, "Dastur nomi noto'g'ri");

/** Agent: foydalanuvchi sessiyasida ishlayotgan dasturlar (tizim jarayonlarisiz) */
export const agentAppUsageSchema = z.object({
  apps: z.array(exeNameSchema).max(50),
});
export type AgentAppUsagePayload = z.infer<typeof agentAppUsageSchema>;

export const pcKillProcessSchema = z.object({ exe: exeNameSchema });
export type PcKillProcessPayload = z.infer<typeof pcKillProcessSchema>;

export const createBlockedAppSchema = z.object({
  exe: exeNameSchema,
  note: z.string().trim().max(120).optional(),
});
export type CreateBlockedAppInput = z.infer<typeof createBlockedAppSchema>;

// --- Ekran rasmi (admin so'rovi bilan, saqlanmaydi) ---

/** Base64 JPEG chegarasi (~1 MB Socket.IO buferi ichida) */
export const SCREENSHOT_MAX_BASE64 = 900_000;

export const pcScreenshotSchema = z.object({ requestId: z.uuid() });
export type PcScreenshotPayload = z.infer<typeof pcScreenshotSchema>;

export const agentScreenshotSchema = z.object({
  requestId: z.uuid(),
  /** JPEG, base64 (prefikssiz); xato bo'lsa yo'q */
  image: z
    .string()
    .max(SCREENSHOT_MAX_BASE64)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/)
    .nullish(),
  width: z.number().int().min(1).max(10_000).nullish(),
  height: z.number().int().min(1).max(10_000).nullish(),
  /** Olinmadi: sabab (masalan, ekran qulf/Shell ulanmagan). .NET agenti null maydonlarni ham yuboradi */
  error: z.string().max(200).nullish(),
  /** Qanday olingan: `gpu` — to'liq kadr, `gdi` — o'yinda HUD'siz/eski kadr bo'lishi mumkin (agent 0.1.20+) */
  method: z.enum(['gpu', 'gdi']).nullish(),
  /** GPU usuli ishlamagan bo'lsa sababi (diagnostika) */
  note: z.string().max(200).nullish(),
});
export type AgentScreenshotPayload = z.infer<typeof agentScreenshotSchema>;

/** O'rnatilgan o'yinlarni skanerlash so'rovi */
export const pcScanGamesSchema = z.object({ requestId: z.uuid() });
export type PcScanGamesPayload = z.infer<typeof pcScanGamesSchema>;

/** Skaner topgan bitta o'yin */
export const scannedGameSchema = z.object({
  name: z.string().min(1).max(120),
  /** To'liq ishga tushirish yo'li: .exe, .bat yoki .cmd, masalan C:\\Games\\CS2\\cs2.exe */
  exePath: z.string().min(1).max(500),
  /** Qayerdan topilgani: Steam | Epic | Riot | Registry */
  source: z.string().max(40).nullish(),
  /** Yorliqdagi ishga tushirish parametrlari (masalan `-game cstrike`) */
  args: z.string().max(500).nullish(),
});
export type ScannedGame = z.infer<typeof scannedGameSchema>;

/** Agent topgan o'rnatilgan o'yinlar ro'yxati (`pc.scanGames` javobi) */
export const gamesScanResultSchema = z.object({
  requestId: z.uuid(),
  games: z.array(scannedGameSchema).max(500),
  /** Skaner bajarilmasa — sabab */
  error: z.string().max(200).nullish(),
});
export type GamesScanResultPayload = z.infer<typeof gamesScanResultSchema>;

export const pcBrowseFilesSchema = z.object({
  requestId: z.uuid(),
  path: z.string().trim().max(500).nullish(),
});
export type PcBrowseFilesPayload = z.infer<typeof pcBrowseFilesSchema>;

export const pcBrowseInputSchema = z.object({
  path: z.string().trim().max(500).nullish(),
});
export type PcBrowseInput = z.infer<typeof pcBrowseInputSchema>;

export const pcFileEntrySchema = z.object({
  name: z.string().min(1).max(255),
  path: z.string().min(1).max(500),
  kind: z.enum(['dir', 'file']),
  size: z.number().int().nonnegative().nullish(),
});
export type PcFileEntry = z.infer<typeof pcFileEntrySchema>;

export const pcFileListResultSchema = z.object({
  requestId: z.uuid(),
  path: z.string().max(500).nullish(),
  parent: z.string().max(500).nullish(),
  roots: z.array(pcFileEntrySchema).max(32),
  entries: z.array(pcFileEntrySchema).max(500),
  error: z.string().max(300).nullish(),
});
export type PcFileListResultPayload = z.infer<typeof pcFileListResultSchema>;

/** Agentni yangilash: arxiv `GET app/agent/download`dan, sha256 mos kelmasa o'rnatilmaydi */
export const pcAgentUpdateSchema = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type PcAgentUpdatePayload = z.infer<typeof pcAgentUpdateSchema>;

/** Yangilanish bosqichlari: sessiya tugashini kutish → yuklash → o'rnatish (yoki xato) */
export const AgentUpdateStateValues = ['WAITING', 'DOWNLOADING', 'INSTALLING', 'FAILED'] as const;
export type AgentUpdateState = (typeof AgentUpdateStateValues)[number];

export const agentUpdateStatusSchema = z.object({
  version: z.string().max(32),
  state: z.enum(AgentUpdateStateValues),
  error: z.string().max(300).nullish(),
});
export type AgentUpdateStatusPayload = z.infer<typeof agentUpdateStatusSchema>;
