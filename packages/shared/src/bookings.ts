import { z } from 'zod';
import { actionReason } from './security';
import { uzPhoneSchema } from './platform';

// --- Bron qilish ---

/** Bron boshlanishidan oldin va keyin shuncha daqiqa PC faqat bron egasi uchun ochiladi */
export const BOOKING_HOLD_MIN = 15;
/** Mijoz shuncha daqiqa oldin bekor qilsa — depozit qaytariladi, kechroq — klubda qoladi */
export const BOOKING_FREE_CANCEL_MIN = 60;
/** Necha kun oldinga bron qilish mumkin */
export const BOOKING_MAX_AHEAD_DAYS = 7;
/** Bir mijozning bir vaqtdagi faol bronlari soni */
export const BOOKING_MAX_ACTIVE_PER_USER = 2;

export const BookingStatusValues = ['BOOKED', 'STARTED', 'CANCELLED', 'NO_SHOW'] as const;
export type BookingStatusValue = (typeof BookingStatusValues)[number];

/** 1–12 soat, 30 daqiqa qadam bilan */
const durationMinSchema = z.coerce
  .number()
  .int()
  .min(60)
  .max(12 * 60)
  .refine((v) => v % 30 === 0, 'Davomiylik 30 daqiqaga karrali bo‘lsin');

export const bookingSlotSchema = z.object({
  clubId: z.uuid(),
  zoneId: z.uuid(),
  startsAt: z.iso.datetime({ offset: true }),
  durationMin: durationMinSchema,
});
/** Mini App: bo'sh joy va depozitni tekshirish (query) */
export type BookingSlotQuery = z.infer<typeof bookingSlotSchema>;
/** Mini App: bron yaratish */
export const createBookingSchema = bookingSlotSchema;
export type CreateBookingInput = BookingSlotQuery;

/** Admin: telefon orqali bron (depozitsiz). PC berilmasa — zonadan bo'shi tanlanadi. */
export const adminCreateBookingSchema = z
  .object({
    zoneId: z.uuid().optional(),
    pcId: z.uuid().optional(),
    startsAt: z.iso.datetime({ offset: true }),
    durationMin: durationMinSchema,
    customerName: z.string().trim().min(1).max(64),
    customerPhone: uzPhoneSchema.optional(),
  })
  .refine((v) => v.zoneId || v.pcId, 'Zona yoki kompyuterni tanlang');
export type AdminCreateBookingInput = z.infer<typeof adminCreateBookingSchema>;

export const adminBookingsQuerySchema = z.object({
  /** Klub vaqtidagi kun (YYYY-MM-DD); berilmasa — hozirdan keyingi 24 soat */
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});
export type AdminBookingsQuery = z.infer<typeof adminBookingsQuerySchema>;

/** Xodim bronni bekor qiladi (depozit qaytadi) — sabab majburiy */
export const cancelBookingSchema = z.object({
  reason: actionReason,
});
export type CancelBookingInput = z.infer<typeof cancelBookingSchema>;
