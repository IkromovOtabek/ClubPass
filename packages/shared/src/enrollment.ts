import { z } from 'zod';
import { AGENT_PAIRING_CODE_LENGTH } from './schemas';
import { macAddressSchema } from './ws-events';

/**
 * Kompyuterni ulash (enrollment). Uch yo'l:
 * 1. Klub o'rnatish tokeni (`cpe_...`): agent o'zini tanitadi → admin "Yangi kompyuterlar"da tasdiqlaydi.
 * 2. Tokensiz o'rnatish: agent ekranida ulanish kodi chiqadi → admin kodni panelga kiritadi → tasdiqlaydi.
 * 3. LAN skaneri: ulangan agent tarmoqdagi qurilmalarni topadi (agent o'rnatilmaganlarini ko'rsatish uchun).
 * Agent kaliti faqat tasdiqdan keyin, `agent/enroll/status` javobida bir marta beriladi.
 */

export const EnrollmentStatusValues = ['UNCLAIMED', 'PENDING', 'APPROVED', 'REJECTED'] as const;
export type EnrollmentStatus = (typeof EnrollmentStatusValues)[number];

export const NetConnectionTypeValues = ['ETHERNET', 'WIFI', 'OTHER', 'UNKNOWN'] as const;
export type NetConnectionType = (typeof NetConnectionTypeValues)[number];

/** O'rnatish tokeni: `cpe_` + base64url */
export const ENROLL_TOKEN_PREFIX = 'cpe_';
/** Token muddati (soat): standart va eng ko'pi */
export const ENROLL_TOKEN_DEFAULT_HOURS = 24;
export const ENROLL_TOKEN_MAX_HOURS = 24 * 7;
/** Tokensiz ulanish kodi shuncha daqiqa amal qiladi (keyin agent yangisini oladi) */
export const ENROLL_CLAIM_TTL_MIN = 15;
/** Agent holatni shuncha soniyada bir so'raydi */
export const ENROLL_POLL_SEC = 5;

const ipv4 = z
  .string()
  .trim()
  .regex(/^(\d{1,3}\.){3}\d{1,3}$/, "IPv4 manzil noto'g'ri");

const shortText = (max: number) => z.string().trim().max(max);

/** Kompyuter ma'lumoti: agent o'zi yig'adi (ro'yxatdan o'tishda va har ulanishda `agent.info`) */
export const deviceInfoSchema = z.object({
  hostname: shortText(128).min(1),
  macAddress: macAddressSchema.optional(),
  localIp: ipv4.optional(),
  connectionType: z.enum(NetConnectionTypeValues).default('UNKNOWN'),
  /** Tarmoq kartasi tezligi (Mbit/s) */
  linkSpeedMbps: z.number().int().min(0).max(400_000).optional(),
  osVersion: shortText(128).optional(),
  cpu: shortText(128).optional(),
  /** Operativ xotira, GB (bir xona aniqlik) */
  ramGb: z.number().min(0).max(4096).optional(),
  gpu: shortText(128).optional(),
  /** Tizim diski hajmi, GB */
  diskGb: z.number().min(0).max(100_000).optional(),
  agentVersion: shortText(32).optional(),
});
export type DeviceInfo = z.infer<typeof deviceInfoSchema>;
/** Bazadagi `hardware` JSON'i (tarmoq maydonlarisiz) */
export type DeviceHardware = Pick<DeviceInfo, 'osVersion' | 'cpu' | 'ramGb' | 'gpu' | 'diskGb'>;

export function hardwareOf(info: DeviceInfo): DeviceHardware {
  const { osVersion, cpu, ramGb, gpu, diskGb } = info;
  return { osVersion, cpu, ramGb, gpu, diskGb };
}

/** Protsessor, videokarta yoki RAM o'zgardimi (OS yangilanishi va disk hisobga olinmaydi) */
export function hardwareChanged(
  prev: DeviceHardware | null | undefined,
  next: DeviceHardware,
): boolean {
  if (!prev) return false;
  const differs = <T>(a: T | undefined, b: T | undefined) =>
    a !== undefined && b !== undefined && a !== b;
  return (
    differs(prev.cpu, next.cpu) ||
    differs(prev.gpu, next.gpu) ||
    (prev.ramGb !== undefined && next.ramGb !== undefined && Math.abs(prev.ramGb - next.ramGb) >= 1)
  );
}

const deviceIdSchema = z.uuid();
const deviceSecretSchema = z.string().min(32).max(128);

// --- Agent → Server (HTTP, kalitsiz) ---
export const agentEnrollSchema = z.object({
  /** Agent bir marta yaratadi va saqlaydi */
  deviceId: deviceIdSchema,
  /** Agent siri: holatni faqat shu qurilma so'ray oladi (serverda hash) */
  deviceSecret: deviceSecretSchema,
  /** Klub o'rnatish tokeni; yo'q bo'lsa — ekranda ulanish kodi chiqadi */
  enrollToken: z
    .string()
    .trim()
    .startsWith(ENROLL_TOKEN_PREFIX)
    .max(128)
    .optional()
    .or(z.literal('').transform(() => undefined)),
  info: deviceInfoSchema,
});
export type AgentEnrollInput = z.infer<typeof agentEnrollSchema>;

export const agentEnrollStatusSchema = z.object({
  deviceId: deviceIdSchema,
  deviceSecret: deviceSecretSchema,
});
export type AgentEnrollStatusInput = z.infer<typeof agentEnrollStatusSchema>;

/** `agent/enroll` va `agent/enroll/status` javobi */
export interface AgentEnrollState {
  enrollmentId: string;
  status: EnrollmentStatus;
  /** UNCLAIMED: ekranda ko'rsatiladigan kod */
  claimCode: string | null;
  claimExpiresAt: string | null;
  /** Klub ma'lum bo'lsa (token yoki kod kiritilgan) */
  clubName: string | null;
  /** APPROVED: kalit faqat bir marta beriladi; keyingi so'rovlarda null */
  agentKey: string | null;
  pcId: string | null;
  pcNumber: number | null;
}

// --- Admin ---
export const createEnrollTokenSchema = z.object({
  hours: z.number().int().min(1).max(ENROLL_TOKEN_MAX_HOURS).default(ENROLL_TOKEN_DEFAULT_HOURS),
});
export type CreateEnrollTokenInput = z.infer<typeof createEnrollTokenSchema>;

export const claimEnrollmentSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(
      new RegExp('^[A-Z0-9]{' + AGENT_PAIRING_CODE_LENGTH + '}$'),
      "Kod 8 ta belgidan iborat bo'lishi kerak",
    ),
});
export type ClaimEnrollmentInput = z.infer<typeof claimEnrollmentSchema>;

export const approveEnrollmentSchema = z.object({
  zoneId: z.uuid(),
  /** Yangi kompyuter raqami; bo'sh — keyingi bo'sh raqam */
  number: z.number().int().min(1).max(9999).optional(),
  /** Agenti yo'q mavjud kompyuterga bog'lash (raqami saqlanadi) */
  pcId: z.uuid().optional(),
});
export type ApproveEnrollmentInput = z.infer<typeof approveEnrollmentSchema>;

export const approveAllEnrollmentsSchema = z.object({ zoneId: z.uuid() });
export type ApproveAllEnrollmentsInput = z.infer<typeof approveAllEnrollmentsSchema>;

// --- LAN skaneri (WS) ---
/** `pc.lanScan` — relay agent tarmoqni ko'zdan kechirsin */
export const lanScanRequestSchema = z.object({ scanId: z.uuid() });
export type LanScanRequestPayload = z.infer<typeof lanScanRequestSchema>;

export const lanDeviceSchema = z.object({
  ip: ipv4,
  mac: macAddressSchema,
  hostname: shortText(128).optional(),
});
export type LanDevicePayload = z.infer<typeof lanDeviceSchema>;

/** `agent.lanScanResult` — topilgan qurilmalar (ARP jadvali, ping'dan keyin) */
export const lanScanResultSchema = z.object({
  scanId: z.uuid(),
  /** Masalan 192.168.1.0/24 */
  subnet: shortText(64).optional(),
  devices: z.array(lanDeviceSchema).max(1024),
});
export type LanScanResultPayload = z.infer<typeof lanScanResultSchema>;

/** Admin'ga: ro'yxatni yangilash signali */
export const enrollmentChangedSchema = z.object({ clubId: z.uuid() });
export type EnrollmentChangedPayload = z.infer<typeof enrollmentChangedSchema>;

export const lanUpdatedSchema = z.object({
  clubId: z.uuid(),
  scanId: z.uuid(),
  count: z.number().int().nonnegative(),
});
export type LanUpdatedPayload = z.infer<typeof lanUpdatedSchema>;

// --- Agentni yuklab olish (ochiq) ---
/** Admin panel "Agentni yuklab olish" tugmasi uchun yuklab olinadigan arxiv nomi */
export const AGENT_DOWNLOAD_FILE_NAME = 'ClubPassAgent-win-x64.zip';

/** `GET app/agent` javobi: agent arxivi serverda bormi */
export interface AgentDownloadInfo {
  available: boolean;
  fileName: string;
  /** Mahalliy fayl bo'lsa — hajmi (bayt); tashqi havolada null */
  sizeBytes: number | null;
  /** Logoli `ClubPass-ulash.exe` serverda bormi (`GET app/agent/connector`) */
  connectorAvailable: boolean;
}

/** Ulash exe'si: panel oxiriga `server\ntoken` + uzunlik (4 bayt LE) + shu belgini yozib beradi */
export const AGENT_CONNECTOR_FILE_NAME = 'ClubPass-ulash.exe';
export const AGENT_CONNECTOR_MAGIC = 'CPULASH1';
