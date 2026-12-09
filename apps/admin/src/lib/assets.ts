/**
 * Yuklangan rasm havolasini brauzer uchun manzilga aylantiradi.
 * `asset:<uuid>` — bazadagi ClubAsset (ochiq `GET /api/assets/:id` orqali), aks holda — tashqi URL.
 */
export function assetSrc(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.startsWith('asset:')) return '/api/assets/' + value.slice('asset:'.length);
  return value;
}
