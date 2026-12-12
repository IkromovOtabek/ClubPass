/** QR token formati (API'dagi QrTokenService bilan bir xil): 16–64 ta base64url belgi. */
const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** `pc_<token>` → token; boshqa ko'rinishda null. */
export function parsePcStartParam(value: string | null | undefined): string | null {
  if (!value?.startsWith('pc_')) return null;
  const token = value.slice(3);
  return TOKEN_RE.test(token) ? token : null;
}

/**
 * Ilova ichidagi skaner o'qigan matndan token: QR'da
 * `https://t.me/<bot>/<app>?startapp=pc_<token>` havolasi bo'ladi.
 */
export function tokenFromQrText(text: string): string | null {
  try {
    const url = new URL(text.trim());
    return parsePcStartParam(url.searchParams.get('startapp'));
  } catch {
    return parsePcStartParam(text.trim());
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Kassadagi rozilik QR'i: `club_<clubId>` → clubId; boshqa ko'rinishda null. */
export function parseClubStartParam(value: string | null | undefined): string | null {
  if (!value?.startsWith('club_')) return null;
  const id = value.slice(5);
  return UUID_RE.test(id) ? id.toLowerCase() : null;
}
