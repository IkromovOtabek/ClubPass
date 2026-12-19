import { z } from 'zod';

// --- Mobil katalog: klub joylashuvi, qidiruv ---

/** Katalog filtridagi qulayliklar (kalitlar; matnlari ilovalarning i18n'ida) */
export const CLUB_AMENITIES = [
  'vip',
  'bootcamp',
  'console',
  'bar',
  'parking',
  'wifi',
  'streamRoom',
  'tournaments',
  'nonSmoking',
  'airCondition',
] as const;
export type ClubAmenity = (typeof CLUB_AMENITIES)[number];

/** Katalogdagi rasm chegarasi */
export const MAX_CLUB_PHOTOS = 8;
export const MAX_CLUB_PHOTO_BYTES = 5 * 1024 * 1024;

/** Radius chegaralari, km */
export const DEFAULT_SEARCH_RADIUS_KM = 10;
export const MAX_SEARCH_RADIUS_KM = 100;

const minuteOfDay = z.number().int().min(0).max(1439);

export const updateClubListingSchema = z
  .object({
    isListed: z.boolean(),
    latitude: z.number().min(-90).max(90).nullable(),
    longitude: z.number().min(-180).max(180).nullable(),
    city: z.string().trim().min(2).max(80).nullable(),
    address: z.string().trim().max(255).nullable(),
    description: z.string().trim().max(1000).nullable(),
    contactPhone: z
      .string()
      .trim()
      .regex(/^\+?\d{9,15}$/, "Telefon raqami noto'g'ri")
      .nullable(),
    /** Ikkalasi null — 24/7 */
    openMin: minuteOfDay.nullable(),
    closeMin: minuteOfDay.nullable(),
    amenities: z.array(z.enum(CLUB_AMENITIES)).max(CLUB_AMENITIES.length),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarishi kerak")
  .refine(
    (v) => (v.latitude === undefined) === (v.longitude === undefined),
    'Kenglik va uzunlik birga yuboriladi',
  )
  .refine(
    (v) => (v.latitude === null) === (v.longitude === null),
    'Kenglik va uzunlik ikkalasi ham beriladi yoki ikkalasi ham null',
  )
  .refine(
    (v) => (v.openMin === undefined) === (v.closeMin === undefined),
    'Ochilish va yopilish vaqti birga yuboriladi',
  )
  .refine(
    (v) => (v.openMin === null) === (v.closeMin === null),
    'Ochilish va yopilish vaqti ikkalasi ham beriladi yoki ikkalasi ham null (24/7)',
  );
export type UpdateClubListingInput = z.infer<typeof updateClubListingSchema>;

export const CLUB_SEARCH_SORTS = ['distance', 'price', 'freePcs', 'name'] as const;
export type ClubSearchSort = (typeof CLUB_SEARCH_SORTS)[number];

const boolParam = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

/** `GET public/clubs` — query satrlari */
export const publicClubsQuerySchema = z
  .object({
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
    radiusKm: z.coerce.number().positive().max(MAX_SEARCH_RADIUS_KM).optional(),
    q: z.string().trim().min(1).max(80).optional(),
    city: z.string().trim().min(1).max(80).optional(),
    /** Vergul bilan: `vip,bar` — hammasi bo'lishi shart */
    amenities: z
      .string()
      .max(300)
      .transform((v) => v.split(',').filter(Boolean))
      .pipe(z.array(z.enum(CLUB_AMENITIES)))
      .optional(),
    /** Zona nomi bo'yicha (masalan, "VIP") — qism mos kelsa */
    zone: z.string().trim().min(1).max(60).optional(),
    /** Soatlik narx chegarasi, tiyin satri */
    maxPricePerHour: z
      .string()
      .regex(/^\d{1,15}$/)
      .transform((v) => BigInt(v))
      .optional(),
    openNow: boolParam.optional(),
    hasFreePcs: boolParam.optional(),
    sort: z.enum(CLUB_SEARCH_SORTS).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
    offset: z.coerce.number().int().min(0).max(10_000).default(0),
  })
  .refine((v) => (v.lat === undefined) === (v.lng === undefined), 'lat va lng birga beriladi')
  .refine(
    (v) => v.sort !== 'distance' || v.lat !== undefined,
    'distance saralash lat/lng talab qiladi',
  );
export type PublicClubsQuery = z.infer<typeof publicClubsQuerySchema>;

/** `GET public/clubs/:id` — masofa uchun ixtiyoriy nuqta */
export const publicClubDetailQuerySchema = z
  .object({
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
  })
  .refine((v) => (v.lat === undefined) === (v.lng === undefined), 'lat va lng birga beriladi');
export type PublicClubDetailQuery = z.infer<typeof publicClubDetailQuerySchema>;

/** Ikki nuqta orasidagi masofa, km (Haversine) */
export function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Radius bo'yicha koordinata oralig'i (SQL'da oldindan saralash uchun; 1° ≈ 111 km — biroz keng, aniq masofa keyin) */
export function boundingBox(lat: number, lng: number, radiusKm: number) {
  const dLat = radiusKm / 111;
  const cos = Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  const dLng = Math.min(180, radiusKm / (111 * cos));
  return { minLat: lat - dLat, maxLat: lat + dLat, minLng: lng - dLng, maxLng: lng + dLng };
}

/** Ish vaqti ichidami (klub vaqtidagi sutka daqiqasi). null/null — 24/7; close < open — tunni kesadi. */
export function isOpenAt(openMin: number | null, closeMin: number | null, minute: number): boolean {
  if (openMin === null || closeMin === null || openMin === closeMin) return true;
  return openMin < closeMin
    ? minute >= openMin && minute < closeMin
    : minute >= openMin || minute < closeMin;
}

export interface PublicClubZone {
  id: string;
  name: string;
  pcCount: number;
  freePcs: number;
  /** Hozirgi tarif, tiyin/soat (satr); tarif yo'q — null */
  pricePerHour: string | null;
}

export interface PublicClubCard {
  id: string;
  name: string;
  city: string | null;
  address: string | null;
  latitude: number;
  longitude: number;
  /** Foydalanuvchidan masofa, km (lat/lng berilganda) */
  distanceKm: number | null;
  openMin: number | null;
  closeMin: number | null;
  isOpen: boolean;
  amenities: ClubAmenity[];
  /** Asosiy rasm havolasi (`/assets/:id`), yo'q — null */
  coverUrl: string | null;
  pcCount: number;
  freePcs: number;
  /** Eng arzon hozirgi soatlik narx, tiyin satri */
  minPricePerHour: string | null;
}

export interface PublicClubPackage {
  id: string;
  zoneId: string;
  name: string;
  price: string;
  durationMin: number | null;
  endsAtMin: number | null;
}

export interface PublicClubDetail extends PublicClubCard {
  description: string | null;
  contactPhone: string | null;
  timezone: string;
  photoUrls: string[];
  zones: PublicClubZone[];
  packages: PublicClubPackage[];
  bookingDepositMinutes: number;
}

export interface PublicClubsPage {
  items: PublicClubCard[];
  total: number;
}
