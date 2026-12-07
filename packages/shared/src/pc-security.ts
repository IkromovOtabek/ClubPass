import { z } from 'zod';

// --- Mijoz kompyuteri xavfsizligi (agent qo'llaydigan qatlamlar) ---

/** Ruxsat etilgan dastur nomi (EXE, `.exe`siz yoki bilan) */
const allowedAppSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[\w .+\-()]+$/, "Dastur nomi noto'g'ri")
  .transform((v) => v.replace(/\.exe$/i, '').toLowerCase());

/**
 * Klub kompyuterlari xavfsizlik siyosati. Texnik rejimda (admin PIN) hammasi vaqtincha o'chadi.
 * - `blockSystemTools` — cmd, PowerShell, regedit, Task Manager, mmc, skript xostlari va h.k. darhol yopiladi.
 * - `restrictShell` — Win+R, boshqaruv paneli/Sozlamalar, Explorer, Ctrl+Alt+Del menyusidagi chiqish/almashish.
 * - `hideDrives` — disklar Explorer va fayl oynalarida ko'rinmaydi.
 * - `blockUsbStorage` — fleshka va boshqa olinadigan disklar o'qilmaydi/yozilmaydi.
 * - `appAllowlist` — faqat Windows, katalogdagi o'yinlar papkasi va `allowedApps` ishlaydi; qolgani yopiladi.
 * - `lockAdminAccounts` — administrator akkauntida ham shu cheklovlar (PIN o'rnatilgan bo'lishi shart).
 */
export const pcSecuritySchema = z.object({
  blockSystemTools: z.boolean(),
  restrictShell: z.boolean(),
  hideDrives: z.boolean(),
  blockUsbStorage: z.boolean(),
  appAllowlist: z.boolean(),
  lockAdminAccounts: z.boolean(),
  /** Qo'shimcha ruxsat etilgan dasturlar (Discord, brauzer, ...) — `appAllowlist` rejimida */
  allowedApps: z
    .array(allowedAppSchema)
    .max(100)
    .transform((a) => [...new Set(a)]),
});
export type PcSecurity = z.infer<typeof pcSecuritySchema>;

export const PcSecurityPresetValues = ['STRICT', 'STANDARD', 'OFF'] as const;
export type PcSecurityPreset = (typeof PcSecurityPresetValues)[number];

/** Tayyor to'plamlar (allowedApps — mavjudi saqlanadi) */
export const PC_SECURITY_PRESETS: Record<PcSecurityPreset, Omit<PcSecurity, 'allowedApps'>> = {
  /** Qattiq: faqat ruxsat etilgan dasturlar, admin akkaunt ham cheklangan */
  STRICT: {
    blockSystemTools: true,
    restrictShell: true,
    hideDrives: true,
    blockUsbStorage: true,
    appAllowlist: true,
    lockAdminAccounts: true,
  },
  /** O'rta: tizim vositalari va Windows bo'shliqlari yopiq, dasturlar erkin */
  STANDARD: {
    blockSystemTools: true,
    restrictShell: true,
    hideDrives: true,
    blockUsbStorage: false,
    appAllowlist: false,
    lockAdminAccounts: false,
  },
  OFF: {
    blockSystemTools: false,
    restrictShell: false,
    hideDrives: false,
    blockUsbStorage: false,
    appAllowlist: false,
    lockAdminAccounts: false,
  },
};

/** Sozlanmagan klub uchun (Club.pcSecurity = null) */
export const DEFAULT_PC_SECURITY: PcSecurity = { ...PC_SECURITY_PRESETS.STANDARD, allowedApps: [] };

/** Bazadagi JSON → siyosat (buzilgan/eski bo'lsa standart) */
export function parsePcSecurity(raw: unknown): PcSecurity {
  const parsed = pcSecuritySchema.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_PC_SECURITY;
}

/** Siyosat qaysi tayyor to'plamga mos (aralash bo'lsa null) */
export function pcSecurityPreset(p: PcSecurity): PcSecurityPreset | null {
  for (const key of PcSecurityPresetValues) {
    const preset = PC_SECURITY_PRESETS[key];
    if ((Object.keys(preset) as (keyof typeof preset)[]).every((k) => preset[k] === p[k]))
      return key;
  }
  return null;
}
