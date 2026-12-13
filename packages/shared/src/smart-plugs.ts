import { z } from 'zod';

/**
 * Aqlli rozetka orqali kompyuterni yoqish: PC tokka rozetka orqali ulanadi, BIOS'da
 * "Restore on AC Power Loss → Power On" yoqilgan. Rozetka o'chirib-yoqilganda PC o'zi yonadi.
 * Klubda yoniq kompyuter bo'lmasa ham ishlaydi (Wake-on-LAN'ga relay kerak).
 */
export const POWER_PROVIDERS = ['TUYA'] as const;
export type PowerProvider = (typeof POWER_PROVIDERS)[number];

/** Tuya Cloud ma'lumot markazlari (iot.tuya.com loyihasidagi "Data Center") */
export const TUYA_REGIONS = {
  EU: 'https://openapi.tuyaeu.com',
  WEU: 'https://openapi-weaz.tuyaeu.com',
  US: 'https://openapi.tuyaus.com',
  UEAZ: 'https://openapi-ueaz.tuyaus.com',
  IN: 'https://openapi.tuyain.com',
  CN: 'https://openapi.tuyacn.com',
  SG: 'https://openapi-sg.iotbing.com',
} as const;
export type TuyaRegion = keyof typeof TUYA_REGIONS;
export const TUYA_REGION_KEYS = Object.keys(TUYA_REGIONS) as [TuyaRegion, ...TuyaRegion[]];

/** Rozetka o'chiq turadigan vaqt (PC quvvat bloki to'liq o'chishi uchun) */
export const POWER_CYCLE_OFF_SEC = 8;
/** Bir PC'ni qayta o'chirib-yoqishdan himoya oralig'i */
export const POWER_CYCLE_LOCK_SEC = 60;

export const putPowerIntegrationSchema = z.object({
  provider: z.enum(POWER_PROVIDERS),
  region: z.enum(TUYA_REGION_KEYS),
  /** Tuya loyihasining Access ID / Client ID */
  clientId: z
    .string()
    .trim()
    .regex(/^[a-z0-9]{8,64}$/i, "Access ID noto'g'ri"),
  /** Access Secret; tahrirda berilmasa eskisi qoladi */
  clientSecret: z
    .string()
    .trim()
    .regex(/^[a-z0-9]{16,128}$/i, "Access Secret noto'g'ri")
    .optional(),
});
export type PutPowerIntegrationInput = z.infer<typeof putPowerIntegrationSchema>;

export const setPcPlugSchema = z.object({
  /** Tuya qurilma ID'si; null — rozetkani PC'dan uzish */
  deviceId: z
    .string()
    .trim()
    .regex(/^[\w-]{6,64}$/, "Qurilma ID noto'g'ri")
    .nullable(),
  /** Rozetkaning kalit kodi (ko'p rozetkalarda `switch_1`) */
  switchCode: z
    .string()
    .trim()
    .regex(/^[a-z0-9_]{1,32}$/)
    .default('switch_1'),
});
export type SetPcPlugInput = z.input<typeof setPcPlugSchema>;

export interface PowerIntegrationView {
  provider: PowerProvider;
  region: TuyaRegion;
  clientId: string;
  hasSecret: boolean;
}

export interface SmartPlugDevice {
  id: string;
  name: string;
  online: boolean;
  /** Kalit kodlari (switch_1, switch …) */
  switchCodes: string[];
  /** Shu rozetkaga bog'langan PC */
  pcId: string | null;
}
