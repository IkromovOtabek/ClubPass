import { describe, expect, it } from 'vitest';
import {
  boundingBox,
  distanceKm,
  isOpenAt,
  publicClubsQuerySchema,
  updateClubListingSchema,
} from './listing';

describe('listing', () => {
  it('masofa: Toshkent — Samarqand ~ 270 km', () => {
    const d = distanceKm(41.3111, 69.2797, 39.6542, 66.9597);
    expect(d).toBeGreaterThan(260);
    expect(d).toBeLessThan(280);
    expect(distanceKm(41, 69, 41, 69)).toBe(0);
  });

  it('bounding box radiusni qamrab oladi', () => {
    const b = boundingBox(41.3, 69.2, 10);
    expect(distanceKm(41.3, 69.2, b.maxLat, 69.2)).toBeGreaterThanOrEqual(9.99);
    expect(distanceKm(41.3, 69.2, 41.3, b.maxLng)).toBeGreaterThanOrEqual(9.99);
  });

  it('ish vaqti: 24/7, kunduzgi, tunni kesuvchi', () => {
    expect(isOpenAt(null, null, 300)).toBe(true);
    expect(isOpenAt(600, 1320, 599)).toBe(false);
    expect(isOpenAt(600, 1320, 600)).toBe(true);
    expect(isOpenAt(600, 1320, 1320)).toBe(false);
    expect(isOpenAt(1200, 360, 100)).toBe(true);
    expect(isOpenAt(1200, 360, 700)).toBe(false);
  });

  it('sxemalar', () => {
    expect(updateClubListingSchema.safeParse({ latitude: 41, longitude: 69 }).success).toBe(true);
    expect(updateClubListingSchema.safeParse({ latitude: 41 }).success).toBe(false);
    expect(updateClubListingSchema.safeParse({ latitude: null, longitude: 69 }).success).toBe(
      false,
    );
    expect(updateClubListingSchema.safeParse({ openMin: null, closeMin: null }).success).toBe(true);
    const q = publicClubsQuerySchema.parse({
      lat: '41.3',
      lng: '69.2',
      amenities: 'vip,bar',
      openNow: 'true',
    });
    expect(q).toMatchObject({ lat: 41.3, amenities: ['vip', 'bar'], openNow: true, limit: 30 });
  });
});
