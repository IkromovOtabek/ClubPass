/**
 * O'yin parametrlari: Valve dvigatellari (GoldSrc — CS 1.6, Half-Life; Source — CS:S, CS:GO, CS2,
 * Dota 2, L4D) konsol o'zgaruvchilarini faqat `+` prefiksi bilan qabul qiladi:
 * `fps_max 200` jimgina e'tiborsiz qoladi, `+fps_max 200` ishlaydi. Admin `+`ni yozishni
 * unutsa ham parametr ishlashi uchun agentga tuzatilgan qator yuboriladi (bazadagi qiymat o'zgarmaydi).
 */

/** Valve dvigatelidagi o'yin exe'lari (yo'lsiz, `.exe`siz, kichik harf) */
const VALVE_ENGINE_EXES = new Set([
  'hl',
  'hlds',
  'cstrike',
  'counter-strike',
  'hl2',
  'csgo',
  'cs2',
  'dota2',
  'left4dead',
  'left4dead2',
  'portal2',
  'tf_win64',
  'tf',
  'insurgency',
]);

function exeBase(exePath: string): string {
  const base = exePath.trim().split(/[\\/]/).pop() ?? '';
  return base.replace(/\.exe$/i, '').toLowerCase();
}

/** Parametr qatorini so'zlarga bo'ladi (qo'shtirnoq ichidagi bo'shliq saqlanadi) */
function tokenize(args: string): string[] {
  return args.match(/"[^"]*"|\S+/g) ?? [];
}

/** Konsol o'zgaruvchisiga o'xshaydi: `fps_max`, `cl_updaterate`, `rate` emas (pastki chiziq bor) */
const CVAR = /^[a-z][a-z0-9]*_[a-z0-9_]+$/i;

/**
 * Valve o'yinida `-`/`+`siz yozilgan konsol o'zgaruvchilariga `+` qo'shadi
 * (`fps_max 200` → `+fps_max 200`). `-freq 100` kabi qiymatlar tegilmaydi. Boshqa o'yinlar — o'zgarishsiz.
 */
export function fixLaunchArgs(exePath: string, args: string | null | undefined): string | null {
  const raw = args?.trim();
  if (!raw) return null;
  if (!VALVE_ENGINE_EXES.has(exeBase(exePath))) return raw;
  const tokens = tokenize(raw);
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] ?? '';
    const prev = tokens[i - 1] ?? '';
    // Oldingi so'z qiymat kutayotgan kalit (-game, +map) bo'lsa — bu uning qiymati
    const isValue = /^[-+]/.test(prev) && !/^[-+]/.test(t) && i > 0 && out[out.length - 1] === prev;
    if (CVAR.test(t) && !isValue) out.push('+' + t);
    else out.push(t);
  }
  return out.join(' ');
}
