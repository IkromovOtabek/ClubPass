import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { PcBanner, Prisma } from '@prisma/client';
import {
  ASSET_BACKGROUND_PREFIX,
  MAX_AGENT_BANNERS,
  type BannerSettingsInput,
  type CatalogBanner,
  type CreateBannerInput,
  type ReorderBannersInput,
  type UpdateBannerInput,
} from '@clubpass/shared';
import { CatalogService } from '../catalog/catalog.service';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';

const gameSelect = { select: { id: true, name: true, iconUrl: true, isActive: true } } as const;

/**
 * Mijoz kompyuteri ekranidagi bannerlar: o'yin tavsiyasi (GAME) yoki yangilik/reklama (PROMO).
 * Agentga `catalog.get` javobida boradi; har o'zgarishda `catalog.updated`.
 */
@Injectable()
export class BannersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly catalog: CatalogService,
  ) {}

  async list(clubId: string) {
    const [items, club] = await Promise.all([
      this.prisma.pcBanner.findMany({
        where: { clubId },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        include: { game: gameSelect },
      }),
      this.prisma.club.findUniqueOrThrow({
        where: { id: clubId },
        select: { bannerIntervalSec: true },
      }),
    ]);
    return { items, intervalSec: club.bannerIntervalSec };
  }

  async create(clubId: string, input: CreateBannerInput) {
    if (input.kind === 'GAME') await this.catalog.game(clubId, input.gameId!);
    await this.checkImage(clubId, input.imageUrl);
    const last = await this.prisma.pcBanner.aggregate({
      where: { clubId },
      _max: { sortOrder: true },
    });
    const banner = await this.prisma.pcBanner.create({
      data: {
        clubId,
        kind: input.kind,
        gameId: input.kind === 'GAME' ? input.gameId! : null,
        title: input.title ?? null,
        body: input.body ?? null,
        buttonText: input.buttonText ?? null,
        imageUrl: input.imageUrl ?? null,
        onLauncher: input.onLauncher ?? true,
        onLock: input.onLock ?? true,
        isActive: input.isActive ?? true,
        sortOrder: (last._max.sortOrder ?? -1) + 1,
        startsAt: input.startsAt ? new Date(input.startsAt) : null,
        endsAt: input.endsAt ? new Date(input.endsAt) : null,
      },
      include: { game: gameSelect },
    });
    this.catalog.changed(clubId);
    return banner;
  }

  async update(clubId: string, bannerId: string, input: UpdateBannerInput) {
    const current = await this.own(clubId, bannerId);
    const kind = input.kind ?? current.kind;
    const gameId = kind === 'GAME' ? (input.gameId ?? current.gameId) : null;
    const title = input.title !== undefined ? input.title : current.title;
    if (kind === 'GAME' && !gameId) throw new BadRequestException("O'yinni tanlang");
    if (kind === 'PROMO' && !title) throw new BadRequestException('Sarlavha kiriting');
    if (kind === 'GAME' && gameId !== current.gameId) await this.catalog.game(clubId, gameId!);
    const startsAt = input.startsAt !== undefined ? input.startsAt : current.startsAt;
    const endsAt = input.endsAt !== undefined ? input.endsAt : current.endsAt;
    if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) {
      throw new BadRequestException("Tugash vaqti boshlanishdan keyin bo'lsin");
    }
    if (input.imageUrl !== undefined && input.imageUrl !== current.imageUrl) {
      await this.checkImage(clubId, input.imageUrl);
    }
    const banner = await this.prisma.$transaction(async (tx) => {
      if (input.imageUrl !== undefined && input.imageUrl !== current.imageUrl) {
        await deleteOwnAsset(tx, clubId, current.imageUrl);
      }
      if (input.videoUrl === null) await deleteOwnAsset(tx, clubId, current.videoUrl);
      return tx.pcBanner.update({
        where: { id: bannerId },
        data: {
          kind,
          gameId,
          ...(input.title !== undefined && { title: input.title }),
          ...(input.body !== undefined && { body: input.body }),
          ...(input.buttonText !== undefined && { buttonText: input.buttonText }),
          ...(input.imageUrl !== undefined && { imageUrl: input.imageUrl }),
          ...(input.videoUrl === null && { videoUrl: null }),
          ...(input.onLauncher !== undefined && { onLauncher: input.onLauncher }),
          ...(input.onLock !== undefined && { onLock: input.onLock }),
          ...(input.isActive !== undefined && { isActive: input.isActive }),
          ...(input.startsAt !== undefined && {
            startsAt: input.startsAt ? new Date(input.startsAt) : null,
          }),
          ...(input.endsAt !== undefined && {
            endsAt: input.endsAt ? new Date(input.endsAt) : null,
          }),
        },
        include: { game: gameSelect },
      });
    });
    this.catalog.changed(clubId);
    return banner;
  }

  async remove(clubId: string, bannerId: string): Promise<void> {
    const current = await this.own(clubId, bannerId);
    await this.prisma.$transaction(async (tx) => {
      await tx.pcBanner.delete({ where: { id: bannerId } });
      await deleteOwnAsset(tx, clubId, current.imageUrl);
      await deleteOwnAsset(tx, clubId, current.videoUrl);
    });
    this.catalog.changed(clubId);
  }

  /** Tartib: berilgan id'lar shu ketma-ketlikda (hammasi shu klubniki bo'lishi shart) */
  async reorder(clubId: string, input: ReorderBannersInput) {
    const ids = [...new Set(input.ids)];
    const found = await this.prisma.pcBanner.count({ where: { clubId, id: { in: ids } } });
    if (found !== ids.length) throw new NotFoundException('Banner topilmadi');
    await this.prisma.$transaction(
      ids.map((id, i) => this.prisma.pcBanner.update({ where: { id }, data: { sortOrder: i } })),
    );
    this.catalog.changed(clubId);
    return this.list(clubId);
  }

  async settings(clubId: string, input: BannerSettingsInput) {
    await this.prisma.club.update({
      where: { id: clubId },
      data: { bannerIntervalSec: input.intervalSec },
    });
    this.catalog.changed(clubId);
    return { intervalSec: input.intervalSec };
  }

  /** Yuklangan rasm (agent `asset:` → ochiq `GET assets/:id`) */
  async setImage(clubId: string, bannerId: string, data: Buffer, mime: string) {
    const current = await this.own(clubId, bannerId);
    const banner = await this.prisma.$transaction(async (tx) => {
      const asset = await tx.clubAsset.create({
        data: { clubId, kind: 'BANNER', mime, size: data.length, data: new Uint8Array(data) },
        select: { id: true },
      });
      await deleteOwnAsset(tx, clubId, current.imageUrl);
      return tx.pcBanner.update({
        where: { id: bannerId },
        data: { imageUrl: ASSET_BACKGROUND_PREFIX + asset.id },
        include: { game: gameSelect },
      });
    });
    this.catalog.changed(clubId);
    return banner;
  }

  /** Yuklangan video (MP4): slayd foni video bo'ladi (rasm o'rniga), matn ustida */
  async setVideo(clubId: string, bannerId: string, data: Buffer) {
    const current = await this.own(clubId, bannerId);
    const banner = await this.prisma.$transaction(async (tx) => {
      const asset = await tx.clubAsset.create({
        data: {
          clubId,
          kind: 'BANNER',
          mime: 'video/mp4',
          size: data.length,
          data: new Uint8Array(data),
        },
        select: { id: true },
      });
      await deleteOwnAsset(tx, clubId, current.videoUrl);
      return tx.pcBanner.update({
        where: { id: bannerId },
        data: { videoUrl: ASSET_BACKGROUND_PREFIX + asset.id },
        include: { game: gameSelect },
      });
    });
    this.catalog.changed(clubId);
    return banner;
  }

  /** Agent katalogi: faol, muddati ichidagi bannerlar; GAME — faol o'yin bo'lsa */
  async forAgent(clubId: string): Promise<{ banners: CatalogBanner[]; bannerIntervalSec: number }> {
    const now = this.clock.now();
    const [rows, club] = await Promise.all([
      this.prisma.pcBanner.findMany({
        where: {
          clubId,
          isActive: true,
          AND: [
            { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
            { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
          ],
        },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        include: { game: gameSelect },
      }),
      this.prisma.club.findUnique({ where: { id: clubId }, select: { bannerIntervalSec: true } }),
    ]);
    const banners = rows
      .filter((b) => b.kind === 'PROMO' || (b.game && b.game.isActive))
      .slice(0, MAX_AGENT_BANNERS)
      .map((b) => ({
        id: b.id,
        kind: b.kind,
        gameId: b.kind === 'GAME' ? b.gameId : null,
        title: b.title ?? b.game?.name ?? '',
        body: b.body,
        buttonText: b.buttonText,
        imageUrl: b.imageUrl ?? (b.kind === 'GAME' ? (b.game?.iconUrl ?? null) : null),
        videoUrl: b.videoUrl,
        onLauncher: b.onLauncher,
        onLock: b.onLock,
      }));
    return { banners, bannerIntervalSec: club?.bannerIntervalSec ?? 8 };
  }

  private async own(clubId: string, bannerId: string): Promise<PcBanner> {
    const b = await this.prisma.pcBanner.findFirst({ where: { id: bannerId, clubId } });
    if (!b) throw new NotFoundException('Banner topilmadi');
    return b;
  }

  /** `asset:` faqat shu klubning yuklangan fayli bo'lishi mumkin */
  private async checkImage(clubId: string, value: string | null | undefined) {
    if (!value?.startsWith(ASSET_BACKGROUND_PREFIX)) return;
    const asset = await this.prisma.clubAsset.findFirst({
      where: { clubId, id: value.slice(ASSET_BACKGROUND_PREFIX.length) },
      select: { id: true },
    });
    if (!asset) throw new BadRequestException('Rasm topilmadi');
  }
}

async function deleteOwnAsset(
  tx: Prisma.TransactionClient,
  clubId: string,
  value: string | null,
): Promise<void> {
  if (!value?.startsWith(ASSET_BACKGROUND_PREFIX)) return;
  await tx.clubAsset.deleteMany({
    // faqat banner uchun yuklangan fayl — o'yin muqovasi va h.k. ga tegilmaydi
    where: { clubId, kind: 'BANNER', id: value.slice(ASSET_BACKGROUND_PREFIX.length) },
  });
}
