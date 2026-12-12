import { z } from 'zod';

/**
 * Klub kameralari (masofadan jonli ko'rish).
 *
 * Kameralar klubning lokal tarmog'ida (NAT ortida), server bulutda. Shuning uchun klubdagi yoniq
 * agent (relay) kameradan RTSP oqimini olib, media serverga (MediaMTX) uzatadi; admin panel uni
 * WebRTC orqali ko'radi. Oqim faqat kimdir ko'rayotganda ishlaydi (ijara — lease).
 */

/** Relay oqimni shuncha soniya ushlab turadi; ko'ruvchi `keepalive` bilan uzaytiradi */
export const CAMERA_STREAM_LEASE_SEC = 60;
/** Admin panel `keepalive` oralig'i */
export const CAMERA_KEEPALIVE_SEC = 20;
/** Ko'rish tokeni (media serverga ulanish uchun) amal qilish muddati */
export const CAMERA_VIEW_TOKEN_TTL_SEC = 300;
/** Media serverdagi yo'l: cam/<cameraId> */
export const cameraMediaPath = (cameraId: string) => 'cam/' + cameraId;
export const CAMERA_MEDIA_PATH_RE =
  /^cam\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** Mashhur ishlab chiqaruvchilar: RTSP yo'li (asosiy va yengil sub-stream) */
export const CAMERA_BRANDS = ['HIKVISION', 'DAHUA', 'UNIVIEW', 'TPLINK', 'EZVIZ', 'OTHER'] as const;
export type CameraBrand = (typeof CAMERA_BRANDS)[number];

/**
 * Brend bo'yicha sinab ko'riladigan yo'llar (birinchisi — yengil sub-stream, internet uchun qulay).
 * Yo'l bo'sh qoldirilsa agent shularni ketma-ket sinaydi.
 */
export const CAMERA_PATH_PRESETS: Record<CameraBrand, string[]> = {
  HIKVISION: ['/Streaming/Channels/102', '/Streaming/Channels/101', '/h264/ch1/sub/av_stream'],
  DAHUA: ['/cam/realmonitor?channel=1&subtype=1', '/cam/realmonitor?channel=1&subtype=0'],
  UNIVIEW: ['/unicast/c1/s1/live', '/unicast/c1/s0/live', '/media/video2'],
  TPLINK: ['/stream2', '/stream1'],
  EZVIZ: ['/h264/ch1/sub/av_stream', '/h264/ch1/main/av_stream'],
  OTHER: [
    '/Streaming/Channels/102',
    '/cam/realmonitor?channel=1&subtype=1',
    '/stream2',
    '/stream1',
    '/live/ch1',
    '/h264',
    '/live',
    '/',
  ],
};

/** Ko'p kanalli NVR/DVR: kanal raqami bo'yicha yo'l (Hikvision 102 → 202, Dahua channel=1 → 2) */
export function cameraPathsFor(brand: CameraBrand, channel = 1): string[] {
  const ch = Math.max(1, Math.min(64, Math.trunc(channel)));
  return CAMERA_PATH_PRESETS[brand].map((p) =>
    p
      .replace(
        /\/Streaming\/Channels\/1(0[12])$/,
        (_m, s: string) => '/Streaming/Channels/' + ch + s,
      )
      .replace(/channel=1&/, 'channel=' + ch + '&')
      .replace(/\/ch1\//, '/ch' + ch + '/')
      .replace(/\/c1\//, '/c' + ch + '/'),
  );
}

/** Kamera bilan ulanish xatolari (agent aniqlaydi, panel o'zbekcha izohlaydi) */
export const CAMERA_ERROR_CODES = [
  /** Manzilga ulanib bo'lmadi (IP noto'g'ri, kamera o'chiq yoki boshqa tarmoqda) */
  'UNREACHABLE',
  /** Javob kelmadi */
  'TIMEOUT',
  /** Portda RTSP xizmati yo'q (port noto'g'ri) */
  'NOT_RTSP',
  /** Login yoki parol noto'g'ri */
  'AUTH_FAILED',
  /** RTSP yo'li topilmadi */
  'NOT_FOUND',
  /** Video formatini o'qib bo'lmadi */
  'UNSUPPORTED',
  /** Relay kompyuterda ffmpeg yo'q */
  'FFMPEG_MISSING',
  /** Media server oqimni qabul qilmadi */
  'PUBLISH_FAILED',
  /** Klubda yoniq kompyuter (relay) yo'q */
  'NO_RELAY',
  'ERROR',
] as const;
export type CameraErrorCode = (typeof CAMERA_ERROR_CODES)[number];

export const CAMERA_STATES = ['starting', 'live', 'error', 'stopped'] as const;
export type CameraState = (typeof CAMERA_STATES)[number];

const hostSchema = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .regex(
    /^[A-Za-z0-9.-]+$/,
    "Manzil faqat IP yoki tarmoq nomi bo'lishi kerak (masalan 192.168.1.64)",
  );
const portSchema = z.number().int().min(1).max(65535);
/** RTSP yo'li: `/` bilan boshlanadi, bo'shliqsiz */
const pathSchema = z
  .string()
  .trim()
  .max(300)
  .regex(/^\/[^\s]*$/, "Yo'l / bilan boshlanishi kerak (masalan /Streaming/Channels/102)");
const credSchema = z.string().max(128);

// --- Admin API ---

export const cameraInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  host: hostSchema,
  port: portSchema.default(554),
  brand: z.enum(CAMERA_BRANDS).default('OTHER'),
  /** null/bo'sh — tekshiruvda brend yo'llari sinab ko'riladi */
  path: pathSchema.nullish(),
  /** NVR kanali (1 — oddiy kamera) */
  channel: z.number().int().min(1).max(64).default(1),
  username: credSchema.nullish(),
  /** Yo'q (undefined) — saqlangani o'zgarmaydi; null/'' — o'chiriladi */
  password: credSchema.nullish(),
  /** Oqimni uzatadigan kompyuter; null — klubdagi istalgan yoniq kompyuter */
  relayPcId: z.uuid().nullish(),
  enabled: z.boolean().default(true),
});
export type CameraInput = z.infer<typeof cameraInputSchema>;

export const cameraUpdateSchema = cameraInputSchema.partial();
export type CameraUpdateInput = z.infer<typeof cameraUpdateSchema>;

/** Saqlashdan oldin ulanishni tekshirish (`cameraId` berilsa — saqlangan parol ishlatiladi) */
export const cameraProbeInputSchema = cameraInputSchema
  .pick({
    host: true,
    port: true,
    brand: true,
    path: true,
    channel: true,
    username: true,
    password: true,
    relayPcId: true,
  })
  .extend({ cameraId: z.uuid().optional() });
export type CameraProbeInput = z.infer<typeof cameraProbeInputSchema>;

export interface CameraView {
  id: string;
  name: string;
  host: string;
  port: number;
  brand: CameraBrand;
  path: string | null;
  channel: number;
  username: string | null;
  /** Parol hech qachon qaytarilmaydi */
  hasPassword: boolean;
  relayPcId: string | null;
  enabled: boolean;
  codec: string | null;
  lastState: CameraState | null;
  lastError: CameraErrorCode | null;
  lastOkAt: string | null;
  sortOrder: number;
}

export interface CameraProbeResult {
  ok: boolean;
  /** Ishlagan yo'l (yo'l sinab topilganda) */
  path?: string | null;
  codec?: string | null;
  error?: CameraErrorCode | null;
  message?: string | null;
  /** Tekshiruv qaysi kompyuterdan qilindi */
  relayPcNumber?: number | null;
}

export interface CameraWatchResult {
  cameraId: string;
  /** Media serverdagi yo'l (cam/<id>) */
  path: string;
  /** Media serverga ulanish tokeni (Basic parol sifatida yuboriladi) */
  token: string;
  /** Admin panel proksisidagi WHEP manzili */
  whepUrl: string;
  relayPcNumber: number;
  leaseSec: number;
}

// --- Server → Agent ---

/** `camera.probe`: kameraga ulanib ko'rish (DESCRIBE); `paths` ketma-ket sinaladi */
export const cameraProbeRequestSchema = z.object({
  requestId: z.uuid(),
  host: hostSchema,
  port: portSchema,
  paths: z.array(pathSchema).min(1).max(12),
  username: credSchema.nullish(),
  password: credSchema.nullish(),
});
export type CameraProbeRequestPayload = z.infer<typeof cameraProbeRequestSchema>;

/** `camera.discover`: tarmoqdagi ONVIF kameralarni qidirish */
export const cameraDiscoverRequestSchema = z.object({ requestId: z.uuid() });
export type CameraDiscoverRequestPayload = z.infer<typeof cameraDiscoverRequestSchema>;

/**
 * `camera.stream`: oqimni boshlash yoki ijarasini uzaytirish (idempotent). Agent `leaseSec` ichida
 * yangi buyruq kelmasa oqimni o'zi to'xtatadi.
 */
export const cameraStreamSchema = z.object({
  cameraId: z.uuid(),
  host: hostSchema,
  port: portSchema,
  path: pathSchema,
  username: credSchema.nullish(),
  password: credSchema.nullish(),
  /** Media serverga uzatish manzili: rtsp://<user>:<token>@server:8554/cam/<id> */
  publishUrl: z.string().regex(/^rtsps?:\/\/\S+$/),
  leaseSec: z.number().int().min(10).max(600),
  /** H.265 kamerani brauzer uchun H.264 ga o'girish */
  transcode: z.boolean(),
});
export type CameraStreamPayload = z.infer<typeof cameraStreamSchema>;

export const cameraStreamStopSchema = z.object({ cameraId: z.uuid() });
export type CameraStreamStopPayload = z.infer<typeof cameraStreamStopSchema>;

// --- Agent → Server ---

const errorCodeSchema = z.enum(CAMERA_ERROR_CODES);

export const cameraProbeResultSchema = z.object({
  requestId: z.uuid(),
  ok: z.boolean(),
  path: z.string().max(300).nullish(),
  codec: z.string().max(20).nullish(),
  error: errorCodeSchema.nullish(),
  message: z.string().max(300).nullish(),
});
export type CameraProbeResultPayload = z.infer<typeof cameraProbeResultSchema>;

export const discoveredCameraSchema = z.object({
  ip: z.string().max(64),
  port: z.number().int().min(1).max(65535).nullish(),
  name: z.string().max(120).nullish(),
  hardware: z.string().max(120).nullish(),
});
export type DiscoveredCamera = z.infer<typeof discoveredCameraSchema>;

export const cameraDiscoverResultSchema = z.object({
  requestId: z.uuid(),
  devices: z.array(discoveredCameraSchema).max(256),
  error: z.string().max(200).nullish(),
});
export type CameraDiscoverResultPayload = z.infer<typeof cameraDiscoverResultSchema>;

export const cameraStatusSchema = z.object({
  cameraId: z.uuid(),
  state: z.enum(CAMERA_STATES),
  error: errorCodeSchema.nullish(),
  message: z.string().max(300).nullish(),
  codec: z.string().max(20).nullish(),
});
export type CameraStatusPayload = z.infer<typeof cameraStatusSchema>;

/** Admin'ga: kamera holati o'zgardi */
export interface CameraStatusChangedPayload {
  clubId: string;
  cameraId: string;
  state: CameraState;
  error: CameraErrorCode | null;
  message: string | null;
}

/** Media server (MediaMTX) `authMethod: http` so'rovi */
export const mediaAuthRequestSchema = z.object({
  user: z.string().optional().default(''),
  password: z.string().optional().default(''),
  token: z.string().optional().default(''),
  ip: z.string().optional().default(''),
  action: z.string(),
  path: z.string().optional().default(''),
  protocol: z.string().optional().default(''),
  id: z.string().nullish(),
  query: z.string().optional().default(''),
});
export type MediaAuthRequest = z.infer<typeof mediaAuthRequestSchema>;
