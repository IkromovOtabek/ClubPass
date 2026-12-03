import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  clubAccessState,
  isClubUsable,
  type CreateNewsInput,
  type UpdateNewsInput,
} from '@clubpass/shared';
import { CatalogService } from '../catalog/catalog.service';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';

const DAY_MS = 86_400_000;
/** Mini App: shu kundan beri o'ynagan klublar yangiliklari */
const MY_CLUBS_DAYS = 90;

const newsSelect = {
  id: true,
  clubId: true,
  title: true,
  body: true,
  imageUrl: true,
  pinned: true,
  publishedAt: true,
  expiresAt: true,
  createdAt: true,
} as const;

/**
 * Klub yangiliklari: admin yozadi, Mini App'da (mijoz o'ynagan klublar) va kompyuter qulf ekranida
 * (agent katalogi orqali) ko'rinadi. Mahkamlanganlari birinchi, keyin yangilari.
 */
@Injectable()
export class NewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly catalog: CatalogService,
  ) {}

  private activeWhere(now: Date): Prisma.ClubNewsWhereInput {
    return { publishedAt: { lte: now }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
  }

  listForClub(clubId: string) {
    return this.prisma.clubNews.findMany({
      where: { clubId },
      orderBy: [{ pinned: 'desc' }, { publishedAt: 'desc' }],
      select: newsSelect,
      take: 100,
    });
  }

  async create(clubId: string, staffUserId: string, input: CreateNewsInput) {
    const news = await this.prisma.clubNews.create({
      data: {
        clubId,
        createdById: staffUserId,
        title: input.title,
        body: input.body,
        imageUrl: input.imageUrl ?? null,
        pinned: input.pinned ?? false,
        expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        publishedAt: this.clock.now(),
      },
      select: newsSelect,
    });
    this.catalog.changed(clubId);
    return news;
  }

  async update(clubId: string, newsId: string, input: UpdateNewsInput) {
    await this.own(clubId, newsId);
    const news = await this.prisma.clubNews.update({
      where: { id: newsId },
      data: {
        ...(input.title !== undefined && { title: input.title }),
        ...(input.body !== undefined && { body: input.body }),
        ...(input.imageUrl !== undefined && { imageUrl: input.imageUrl }),
        ...(input.pinned !== undefined && { pinned: input.pinned }),
        ...(input.expiresAt !== undefined && {
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        }),
      },
      select: newsSelect,
    });
    this.catalog.changed(clubId);
    return news;
  }

  async remove(clubId: string, newsId: string): Promise<void> {
    await this.own(clubId, newsId);
    await this.prisma.clubNews.delete({ where: { id: newsId } });
    this.catalog.changed(clubId);
  }

  /** Mini App: mijoz oxirgi 90 kunda o'ynagan (faol) klublar yangiliklari */
  async forUser(userId: string) {
    const now = this.clock.now();
    const since = new Date(now.getTime() - MY_CLUBS_DAYS * DAY_MS);
    const clubs = await this.prisma.club.findMany({
      where: { sessions: { some: { userId, startedAt: { gte: since } } } },
      select: { id: true, name: true, status: true, trialEndsAt: true },
    });
    const usable = clubs.filter((c) => isClubUsable(clubAccessState(c, now)));
    if (usable.length === 0) return [];
    const names = new Map(usable.map((c) => [c.id, c.name]));
    const rows = await this.prisma.clubNews.findMany({
      where: { clubId: { in: usable.map((c) => c.id) }, ...this.activeWhere(now) },
      orderBy: [{ pinned: 'desc' }, { publishedAt: 'desc' }],
      select: newsSelect,
      take: 30,
    });
    return rows.map((n) => ({ ...n, clubName: names.get(n.clubId)! }));
  }

  /** Agent qulf ekrani: shu klubning faol yangiliklari (5 tagacha) */
  async forAgent(clubId: string) {
    const rows = await this.prisma.clubNews.findMany({
      where: { clubId, ...this.activeWhere(this.clock.now()) },
      orderBy: [{ pinned: 'desc' }, { publishedAt: 'desc' }],
      select: { id: true, title: true, body: true, imageUrl: true },
      take: 5,
    });
    return rows;
  }

  private async own(clubId: string, newsId: string) {
    const n = await this.prisma.clubNews.findFirst({ where: { id: newsId, clubId } });
    if (!n) throw new NotFoundException('Yangilik topilmadi');
    return n;
  }
}
