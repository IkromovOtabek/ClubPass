/** O'yin ishga tushiriladigan fayl: .exe, .bat yoki .cmd — to'liq Windows yo'li */
export const GAME_PATH_RE = /^[A-Za-z]:\\.+\.(?:exe|bat|cmd)$/i;

/** Admin kiritgan yo'l o'yin ishga tushirish fayli ekanini tekshiradi */
export function isGamePath(path: string): boolean {
  return GAME_PATH_RE.test(path.trim());
}
