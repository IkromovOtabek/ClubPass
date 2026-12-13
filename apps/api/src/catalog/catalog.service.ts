import { Injectable, NotFoundException } from '@nestjs/common';
import { ServerToAgentEvent, fixLaunchArgs, type CatalogPayload } from '@clubpass/shared';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';

/** Sotuvda bormi: qoldig'i 0 emas; combo — tarkibidagi hisoblanadigan mahsulotlar yetarli. */
function inStock(i: {
  stock: number | null;
  components: { qty: number; item: { stock: number | null } }[];
}): boolean {
  if (i.components.length > 0) {
    return i.components.every((c) => c.item.stock === null || c.item.stock >= c.qty);
  }
  return i.stock === null || i.stock > 0;
}

/** O'yinlar katalogi va bar menyusi; agentlar uchun yig'ma ko'rinish. */
@Injectable()
export class CatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  /** Agent launcher'i va buyurtma oynasi uchun: faqat faol o'yin/kategoriya/mahsulotlar. */
  async forAgent(clubId: string): Promise<CatalogPayload> {
    const [games, categories] = await Promise.all([
      this.prisma.game.findMany({
        where: { clubId, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.menuCategory.findMany({
        where: { clubId, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: {
          items: {
            where: { isActive: true },
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
            include: { components: { include: { item: { select: { stock: true } } } } },
          },
        },
      }),
    ]);
    return {
      games: games.map((g) => ({
        id: g.id,
        name: g.name,
        exePath: g.exePath,
        // Valve o'yinlarida + siz konsol buyruqlari ishlamaydi — tuzatib yuboramiz
        args: fixLaunchArgs(g.exePath, g.args),
        iconUrl: g.iconUrl,
        group: g.groupName,
      })),
      menu: categories
        .map((c) => ({ ...c, items: c.items.filter(inStock) }))
        .filter((c) => c.items.length > 0)
        .map((c) => ({
          id: c.id,
          name: c.name,
          items: c.items.map((i) => ({
            id: i.id,
            name: i.name,
            price: i.price.toString(),
            photoUrl: i.photoUrl,
          })),
        })),
    };
  }

  /** Katalog o'zgardi — klubning ulangan agentlari qayta so'raydi. */
  changed(clubId: string): void {
    this.realtime.toClubAgents(clubId, ServerToAgentEvent.CatalogUpdated);
  }

  async game(clubId: string, gameId: string) {
    const g = await this.prisma.game.findFirst({ where: { id: gameId, clubId } });
    if (!g) throw new NotFoundException("O'yin topilmadi");
    return g;
  }

  async category(clubId: string, categoryId: string) {
    const c = await this.prisma.menuCategory.findFirst({ where: { id: categoryId, clubId } });
    if (!c) throw new NotFoundException('Kategoriya topilmadi');
    return c;
  }

  async item(clubId: string, itemId: string) {
    const i = await this.prisma.menuItem.findFirst({ where: { id: itemId, clubId } });
    if (!i) throw new NotFoundException('Mahsulot topilmadi');
    return i;
  }
}
