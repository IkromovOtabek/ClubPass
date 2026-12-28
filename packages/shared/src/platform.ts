import { z } from 'zod';

// --- Platforma: klub egasining o'zi ro'yxatdan o'tishi va super admin ---

export const ClubStatusValues = ['TRIAL', 'ACTIVE', 'SUSPENDED'] as const;
export type ClubStatusValue = (typeof ClubStatusValues)[number];

/**
 * Klubdan foydalanish holati: TRIAL muddati o'tgan bo'lsa — TRIAL_EXPIRED.
 * `usable` false bo'lsa klub panel, agent va yangi sessiyalardan foydalana olmaydi.
 */
export type ClubAccessState = ClubStatusValue | 'TRIAL_EXPIRED';
export function clubAccessState(
  club: { status: ClubStatusValue; trialEndsAt: Date | string | null },
  now: Date,
): ClubAccessState {
  if (club.status !== 'TRIAL') return club.status;
  if (club.trialEndsAt && new Date(club.trialEndsAt).getTime() <= now.getTime()) {
    return 'TRIAL_EXPIRED';
  }
  return 'TRIAL';
}
export function isClubUsable(state: ClubAccessState): boolean {
  return state === 'ACTIVE' || state === 'TRIAL';
}

const loginSchema = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .regex(/^[A-Za-z0-9._-]+$/, 'Login faqat lotin harflari, raqam va . _ - belgilaridan');
/** +998XXXXXXXXX (bo'shliq va chiziqchalar olib tashlanadi) */
export const uzPhoneSchema = z
  .string()
  .transform((v) => v.replace(/[\s()-]/g, ''))
  .pipe(z.string().regex(/^\+998\d{9}$/, 'Telefon +998XXXXXXXXX formatida'));

/**
 * Erkin yozilgan O'zbekiston raqamini `+998XXXXXXXXX` ko'rinishiga keltiradi (import uchun):
 * `90 123 45 67`, `998901234567`, `+998 (90) 123-45-67`, `8 90 1234567`. Bo'lmasa null.
 */
export function normalizeUzPhone(raw: string): string | null {
  let d = raw.replace(/\D/g, '');
  if (d.length === 10 && d.startsWith('8')) d = d.slice(1);
  if (d.length === 9) d = '998' + d;
  return /^998\d{9}$/.test(d) ? '+' + d : null;
}

export const registerClubSchema = z.object({
  clubName: z.string().trim().min(2).max(120),
  address: z.string().trim().max(255).optional(),
  firstName: z.string().trim().min(1).max(64),
  phone: uzPhoneSchema,
  login: loginSchema,
  password: z.string().min(8, 'Parol kamida 8 belgi').max(128),
});
export type RegisterClubInput = z.infer<typeof registerClubSchema>;

/** Super admin klub egasini (login/parol) va uning klubini qo'lda qo'shadi */
/** ONLINE — bulutda, OFFLINE — klub ichidagi lokal serverda (internetsiz), GLAVNIY — lokal server bulut bilan bog'langan */
export const ClubHostingValues = ['ONLINE', 'OFFLINE', 'GLAVNIY'] as const;
export type ClubHostingValue = (typeof ClubHostingValues)[number];

export const createPlatformClubSchema = registerClubSchema.extend({
  hosting: z.enum(ClubHostingValues).default('ONLINE'),
  status: z.enum(['TRIAL', 'ACTIVE']),
  /** Faqat TRIAL uchun: sinov necha kun (1–365) */
  trialDays: z.number().int().min(1).max(365).optional(),
});
export type CreatePlatformClubInput = z.infer<typeof createPlatformClubSchema>;

/** Oflayn klubga litsenziya: `serverId` — klub panelida ko'rinadigan server kodi, `until` — oxirgi kun */
export const issueLicenseSchema = z.object({
  serverId: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/, "Server kodi XXXX-XXXX-XXXX ko'rinishida"),
  until: z.iso.date(),
});
export type IssueLicenseInput = z.infer<typeof issueLicenseSchema>;

/** Egasi yangi filial qo'shadi */
export const createBranchSchema = z.object({
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().max(255).optional(),
});
export type CreateBranchInput = z.infer<typeof createBranchSchema>;

export const platformClubsQuerySchema = z.object({
  q: z.string().trim().max(64).optional(),
  status: z.enum([...ClubStatusValues, 'TRIAL_EXPIRED']).optional(),
});
export type PlatformClubsQuery = z.infer<typeof platformClubsQuerySchema>;

export const updatePlatformClubSchema = z
  .object({
    status: z.enum(ClubStatusValues),
    /** Sinov muddati oxiri (ISO); null — muddatsiz */
    trialEndsAt: z.iso.datetime().nullable(),
    /** Komissiya, bazis punktda (100 = 1%), 0–5000 */
    commissionBps: z.number().int().min(0).max(5000),
    platformNote: z.string().trim().max(500).nullable(),
    hosting: z.enum(ClubHostingValues),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarishi kerak");
export type UpdatePlatformClubInput = z.infer<typeof updatePlatformClubSchema>;
