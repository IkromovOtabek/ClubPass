import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PcStatus, Prisma } from '@prisma/client';
import {
  CLUB_AMENITIES,
  DEFAULT_SEARCH_RADIUS_KM,
  MAX_CLUB_PHOTOS,
  boundingBox,
  clubAccessState,
  distanceKm,
  isClubUsable,
  isOpenAt,
  type ClubAmenity,
  type PublicClubCard,
  type PublicClubDetail,
  type PublicClubZone,
  type PublicClubsPage,
  type PublicClubsQuery,
  type UpdateClubListingInput,
} from '@clubpass/shared';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { minuteOfDay, selectTariff } from '../sessions/tariff-selection';

export const PHOTO_KIND = 'PHOTO';

const listingSelect = {
  id: true,
  name: true,
  isListed: true,
  latitude: true,
  longitude: true,
  city: true,
  address: true,
  description: true,
  contactPhone: true,
  openMin: true,
  closeMin: true,
  amenities: true,
} satisfies Prisma.ClubSelect;

const cardSelect = {
  ...listingSelect,
  timezone: true,
  status: true,
  trialEndsAt: true,
  bookingDepositMinutes: true,
  assets: {
    where: { kind: PHOTO_KIND },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  },
  zones: {
    select: {
      id: true,
      name: true,
      tariffs: { where: { isActive: true } },
      pcs: { where: { archivedAt: null }, select: { status: true } },
    },
    orderBy: { name: 'asc' },
  },
} satisfies Prisma.ClubSelect;
type CardRow = Prisma.ClubGetPayload<{ select: typeof cardSelect }>;

const assetUrl = (id: string) => `/assets/${id}`;
const knownAmenities = (list: string[]) =>
  list.filter((a): a is ClubAmenity => (CLUB_AMENITIES as readonly string[]).includes(a));

/** Mobil katalog: klub egasi joylashuv/ma'lumotlarni to'ldiradi, mijozlar xaritadan qidiradi. */
@Injectable()
export class ListingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  // --- Admin ---

  async getForStaff(clubId: string) {
    const club = await this.prisma.club.findUniqueOrThrow({
      where: { id: clubId },
      select: {
        ...listingSelect,
        assets: {
          where: { kind: PHOTO_KIND },
          select: { id: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    const { assets, ...rest } = club;
    return {
      ...rest,
      amenities: knownAmenities(rest.amenities),
      photos: assets.map((a) => ({ id: a.id, url: assetUrl(a.id) })),
    };
  }

  async update(clubId: string, body: UpdateClubListingInput) {
    const current = await this.prisma.club.findUniqueOrThrow({
      where: { id: clubId },
      select: { isListed: true, latitude: true },
    });
    const isListed = body.isListed ?? current.isListed;
    const latitude = body.latitude !== undefined ? body.latitude : current.latitude;
    if (isListed && latitude === null) {
      throw new BadRequestException("Katalogda ko'rsatish uchun avval xaritada joyni belgilang");
    }
    const amenities = body.amenities && [...new Set(body.amenities)];
    await this.prisma.club.update({
      where: { id: clubId },
      data: { ...body, ...(amenities && { amenities }) },
    });
    return this.getForStaff(clubId);
  }

  async addPhoto(clubId: string, mime: string, buffer: Buffer) {
    return this.prisma.$transaction(async (tx) => {
      // Parallel yuklashda chegara oshmasin
      await tx.$queryRaw`SELECT id FROM "Club" WHERE id = ${clubId}::uuid FOR UPDATE`;
      const count = await tx.clubAsset.count({ where: { clubId, kind: PHOTO_KIND } });
      if (count >= MAX_CLUB_PHOTOS) {
        throw new BadRequestException(`Ko'pi bilan ${MAX_CLUB_PHOTOS} ta rasm`);
      }
      const asset = await tx.clubAsset.create({
        data: { clubId, kind: PHOTO_KIND, mime, size: buffer.length, data: new Uint8Array(buffer) },
        select: { id: true },
      });
      return { id: asset.id, url: assetUrl(asset.id) };
    });
  }

  async deletePhoto(clubId: string, assetId: string) {
    const { count } = await this.prisma.clubAsset.deleteMany({
      where: { id: assetId, clubId, kind: PHOTO_KIND },
    });
    if (!count) throw new NotFoundException('Rasm topilmadi');
  }

  // --- Ochiq katalog ---

  async search(q: PublicClubsQuery): Promise<PublicClubsPage> {
    const now = this.clock.now();
    const hasPoint = q.lat !== undefined && q.lng !== undefined;
    const radiusKm = q.radiusKm ?? DEFAULT_SEARCH_RADIUS_KM;
    const box = hasPoint ? boundingBox(q.lat!, q.lng!, radiusKm) : null;

    const rows = await this.prisma.club.findMany({
      where: {
        isListed: true,
        latitude: box ? { gte: box.minLat, lte: box.maxLat } : { not: null },
        longitude: box ? { gte: box.minLng, lte: box.maxLng } : { not: null },
        ...(q.city && { city: { equals: q.city, mode: 'insensitive' } }),
        ...(q.amenities?.length && { amenities: { hasEvery: q.amenities } }),
        ...(q.q && {
          OR: [
            { name: { contains: q.q, mode: 'insensitive' } },
            { address: { contains: q.q, mode: 'insensitive' } },
            { city: { contains: q.q, mode: 'insensitive' } },
          ],
        }),
        ...(q.zone && { zones: { some: { name: { contains: q.zone, mode: 'insensitive' } } } }),
      },
      select: cardSelect,
      take: 2000,
    });

    let cards = rows
      .filter((c) => isClubUsable(clubAccessState(c, now)))
      .map((c) => this.toCard(c, now, hasPoint ? { lat: q.lat!, lng: q.lng! } : null).card)
      .filter((c) => c.pcCount > 0)
      .filter((c) => c.distanceKm === null || c.distanceKm <= radiusKm)
      .filter((c) => !q.openNow || c.isOpen)
      .filter((c) => !q.hasFreePcs || c.freePcs > 0)
      .filter(
        (c) =>
          q.maxPricePerHour === undefined ||
          (c.minPricePerHour !== null && BigInt(c.minPricePerHour) <= q.maxPricePerHour),
      );

    const sort = q.sort ?? (hasPoint ? 'distance' : 'name');
    const price = (c: PublicClubCard) =>
      c.minPricePerHour === null ? Number.MAX_SAFE_INTEGER : Number(c.minPricePerHour);
    cards = cards.sort((a, b) => {
      const d =
        sort === 'distance'
          ? (a.distanceKm ?? 0) - (b.distanceKm ?? 0)
          : sort === 'price'
            ? price(a) - price(b)
            : sort === 'freePcs'
              ? b.freePcs - a.freePcs
              : 0;
      return d !== 0 ? d : a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
    });
    return { total: cards.length, items: cards.slice(q.offset, q.offset + q.limit) };
  }

  async detail(clubId: string, from?: { lat: number; lng: number }): Promise<PublicClubDetail> {
    const now = this.clock.now();
    const club = await this.prisma.club.findFirst({
      where: { id: clubId, isListed: true, latitude: { not: null } },
      select: {
        ...cardSelect,
        zones: {
          ...cardSelect.zones,
          select: {
            ...cardSelect.zones.select,
            packages: {
              where: { isActive: true },
              orderBy: [{ sortOrder: 'asc' }, { price: 'asc' }],
            },
          },
        },
      },
    });
    if (!club || !isClubUsable(clubAccessState(club, now))) {
      throw new NotFoundException('Klub topilmadi');
    }
    const { card, zones } = this.toCard(club, now, from ?? null);
    return {
      ...card,
      description: club.description,
      contactPhone: club.contactPhone,
      timezone: club.timezone,
      bookingDepositMinutes: club.bookingDepositMinutes,
      photoUrls: club.assets.map((a) => assetUrl(a.id)),
      zones,
      packages: club.zones
        .filter((z) => z.pcs.length > 0)
        .flatMap((z) =>
          z.packages.map((p) => ({
            id: p.id,
            zoneId: z.id,
            name: p.name,
            price: p.price.toString(),
            durationMin: p.durationMin,
            endsAtMin: p.endsAtMin,
          })),
        ),
    };
  }

  private toCard(
    c: CardRow,
    now: Date,
    from: { lat: number; lng: number } | null,
  ): { card: PublicClubCard; zones: PublicClubZone[] } {
    const zones: PublicClubZone[] = c.zones
      .filter((z) => z.pcs.length > 0)
      .map((z) => {
        const tariff = selectTariff(z.tariffs, now, c.timezone);
        return {
          id: z.id,
          name: z.name,
          pcCount: z.pcs.length,
          freePcs: z.pcs.filter((p) => p.status === PcStatus.IDLE).length,
          pricePerHour: tariff ? tariff.pricePerHour.toString() : null,
        };
      });
    const prices = zones.flatMap((z) => (z.pricePerHour === null ? [] : [BigInt(z.pricePerHour)]));
    const minPrice = prices.length ? prices.reduce((a, b) => (b < a ? b : a)) : null;
    const lat = c.latitude!;
    const lng = c.longitude!;
    return {
      zones,
      card: {
        id: c.id,
        name: c.name,
        city: c.city,
        address: c.address,
        latitude: lat,
        longitude: lng,
        distanceKm: from ? Math.round(distanceKm(from.lat, from.lng, lat, lng) * 100) / 100 : null,
        openMin: c.openMin,
        closeMin: c.closeMin,
        isOpen: isOpenAt(c.openMin, c.closeMin, minuteOfDay(now, c.timezone)),
        amenities: knownAmenities(c.amenities),
        coverUrl: c.assets[0] ? assetUrl(c.assets[0].id) : null,
        pcCount: zones.reduce((s, z) => s + z.pcCount, 0),
        freePcs: zones.reduce((s, z) => s + z.freePcs, 0),
        minPricePerHour: minPrice === null ? null : minPrice.toString(),
      },
    };
  }
}
