import { z } from 'zod';

/** Lokal (internetsiz) server: ClubPass klub ichidagi kompyuterda ishlaydi, litsenziya oflayn tekshiriladi. */

export const LICENSE_PREFIX = 'CPL1';
/** Panel shuncha kun qolganda ogohlantiradi */
export const LICENSE_WARN_DAYS = 14;

/** Litsenziya kaliti ichidagi imzolangan ma'lumot */
export const licensePayloadSchema = z.object({
  /** Faqat shu serverda ishlaydi (panelda ko'rinadigan server kodi) */
  serverId: z.string().min(1).max(64),
  /** Kimga berilgan (ko'rsatish uchun) */
  club: z.string().min(1).max(120),
  issuedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});
export type LicensePayload = z.infer<typeof licensePayloadSchema>;

export const installLicenseSchema = z.object({ key: z.string().trim().min(20).max(4000) });
export type InstallLicenseInput = z.infer<typeof installLicenseSchema>;

/**
 * NONE — kalit kiritilmagan (sinov muddati amal qiladi), VALID — amalda, EXPIRED — muddati tugagan,
 * CLOCK — server soati orqaga surilgan.
 */
export type LicenseState = 'NONE' | 'VALID' | 'EXPIRED' | 'CLOCK';

export interface LocalServerStatus {
  offline: boolean;
  /** Agentlar ulanadigan lokal manzil (http://192.168.1.10:4000); bulutda null */
  agentUrl: string | null;
  /** Bulutga ulangan glavniy: kassada mijoz hamyonini to'ldirsa bo'ladi */
  cloudLinked: boolean;
  serverId: string | null;
  /** Ulash dasturi glavniyni ro'yxatda shu nomlar bilan ko'rsatadi; bulutda null */
  clubName: string | null;
  computerName: string | null;
  license: { state: LicenseState; club: string | null; expiresAt: string | null } | null;
}
