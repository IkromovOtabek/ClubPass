import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, StockReason } from '@prisma/client';
import type { StockMoveInput } from '@clubpass/shared';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

/**
 * Bar ombori: mahsulot qoldig'i (`MenuItem.stock`, null — hisoblanmaydi) va jurnal
 * (`StockMovement`). Buyurtmada chiqim (combo — tarkibidagi mahsulotlardan), bekorda qaytim,
 * kirim va tuzatish. Kamaytirish `stock >= need` sharti bilan atomik — manfiyga tushmaydi.
 */
@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Buyurtma qatorlari bo'yicha chiqim. Yetmasa — 409 (butun buyurtma bekor bo'ladi).
   * Qaytadi: qoldig'i 0 ga tushgan mahsulot bormi (agent menyusini yangilash uchun).
   */
  async reserve(
    tx: Tx,
    clubId: string,
    orderId: string,
    lines: { menuItemId: string; qty: number }[],
  ): Promise<boolean> {
    const items = await tx.menuItem.findMany({
      where: { id: { in: lines.map((l) => l.menuItemId) }, clubId },
      include: { components: { include: { item: true } } },
    });
    const byId = new Map(items.map((i) => [i.id, i]));
    // Har bir hisoblanadigan mahsulotga jami ehtiyoj (combo — tarkib bo'yicha)
    const need = new Map<string, { name: string; qty: number }>();
    const add = (id: string, name: string, qty: number) =>
      need.set(id, { name, qty: (need.get(id)?.qty ?? 0) + qty });
    for (const l of lines) {
      const item = byId.get(l.menuItemId);
      if (!item) continue;
      if (item.components.length > 0) {
        for (const c of item.components) {
          if (c.item.stock !== null) add(c.itemId, c.item.name, c.qty * l.qty);
        }
      } else if (item.stock !== null) {
        add(item.id, item.name, l.qty);
      }
    }
    let soldOut = false;
    for (const [id, n] of need) {
      const rows = await tx.$queryRaw<{ stock: number }[]>`
        UPDATE "MenuItem" SET "stock" = "stock" - ${n.qty}, "updatedAt" = NOW()
        WHERE "id" = ${id}::uuid AND "stock" >= ${n.qty}
        RETURNING "stock"`;
      const row = rows[0];
      if (!row) throw new ConflictException(n.name + ' yetarli emas');
      if (row.stock === 0) soldOut = true;
      await tx.stockMovement.create({
        data: {
          clubId,
          menuItemId: id,
          delta: -n.qty,
          reason: StockReason.ORDER,
          stockAfter: row.stock,
          refId: orderId,
        },
      });
    }
    return soldOut;
  }

  /** Bekor qilingan buyurtma: chiqimlar qaytariladi (bir marta). Qaytadi: 0 dan chiqqan bormi. */
  async release(tx: Tx, orderId: string): Promise<boolean> {
    const already = await tx.stockMovement.count({
      where: { refId: orderId, reason: StockReason.CANCEL },
    });
    if (already > 0) return false;
    const moves = await tx.stockMovement.findMany({
      where: { refId: orderId, reason: StockReason.ORDER },
    });
    let restocked = false;
    for (const m of moves) {
      const rows = await tx.$queryRaw<{ stock: number | null }[]>`
        UPDATE "MenuItem" SET "stock" = "stock" + ${-m.delta}, "updatedAt" = NOW()
        WHERE "id" = ${m.menuItemId}::uuid AND "stock" IS NOT NULL
        RETURNING "stock"`;
      const row = rows[0];
      if (!row || row.stock === null) continue; // hisob o'chirilgan — qaytarish shart emas
      if (row.stock === -m.delta) restocked = true;
      await tx.stockMovement.create({
        data: {
          clubId: m.clubId,
          menuItemId: m.menuItemId,
          delta: -m.delta,
          reason: StockReason.CANCEL,
          stockAfter: row.stock,
          refId: orderId,
        },
      });
    }
    return restocked;
  }

  /** Kirim yoki tuzatish (xodim). Qaytadi: yangi qoldiq va agent menyusi o'zgardimi. */
  async move(clubId: string, itemId: string, userId: string, input: StockMoveInput) {
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.menuItem.findFirst({
        where: { id: itemId, clubId },
        include: { _count: { select: { components: true } } },
      });
      if (!item) throw new NotFoundException('Mahsulot topilmadi');
      if (item._count.components > 0) {
        throw new BadRequestException('Combo qoldig‘i tarkibidagi mahsulotlardan hisoblanadi');
      }
      if (item.stock === null) throw new BadRequestException('Bu mahsulotda ombor hisobi o‘chiq');
      const rows = await tx.$queryRaw<{ stock: number }[]>`
        UPDATE "MenuItem" SET "stock" = "stock" + ${input.delta}, "updatedAt" = NOW()
        WHERE "id" = ${itemId}::uuid AND "stock" + ${input.delta} >= 0
        RETURNING "stock"`;
      const row = rows[0];
      if (!row) throw new ConflictException('Qoldiq manfiy bo‘lib qoladi');
      await tx.stockMovement.create({
        data: {
          clubId,
          menuItemId: itemId,
          delta: input.delta,
          reason: input.reason as StockReason,
          stockAfter: row.stock,
          userId,
          note: input.note ?? null,
        },
      });
      const before = row.stock - input.delta;
      return { stock: row.stock, availabilityChanged: (before === 0) !== (row.stock === 0) };
    });
  }

  /** Mahsulot yaratilganda boshlang'ich qoldiq — jurnalga kirim sifatida. */
  async initial(tx: Tx, clubId: string, itemId: string, stock: number, userId: string) {
    if (stock <= 0) return;
    await tx.stockMovement.create({
      data: {
        clubId,
        menuItemId: itemId,
        delta: stock,
        reason: StockReason.RECEIPT,
        stockAfter: stock,
        userId,
        note: "Boshlang'ich qoldiq",
      },
    });
  }

  /**
   * Combo tarkibini tekshirib saqlaydi: hammasi shu klubning oddiy (combo bo'lmagan)
   * mahsulotlari, combo o'zini o'z ichiga olmaydi.
   */
  async setComponents(
    tx: Tx,
    clubId: string,
    comboId: string,
    components: { itemId: string; qty: number }[] | null,
  ): Promise<void> {
    await tx.comboComponent.deleteMany({ where: { comboId } });
    if (!components || components.length === 0) return;
    if (components.some((c) => c.itemId === comboId)) {
      throw new BadRequestException('Combo o‘zini o‘z ichiga ololmaydi');
    }
    const parts = await tx.menuItem.findMany({
      where: { id: { in: components.map((c) => c.itemId) }, clubId },
      include: { _count: { select: { components: true } } },
    });
    if (parts.length !== components.length || parts.some((p) => p._count.components > 0)) {
      throw new BadRequestException('Combo tarkibi — shu klubning oddiy mahsulotlari bo‘lsin');
    }
    // Combo boshqa combo tarkibida bo'lsa — ichma-ich bo'lib qoladi
    const nested = await tx.comboComponent.count({ where: { itemId: comboId } });
    if (nested > 0) throw new BadRequestException('Bu mahsulot boshqa combo tarkibida');
    await tx.comboComponent.createMany({
      data: components.map((c) => ({ comboId, itemId: c.itemId, qty: c.qty })),
    });
  }

  movements(clubId: string, itemId: string | undefined, limit: number) {
    return this.prisma.stockMovement.findMany({
      where: { clubId, ...(itemId && { menuItemId: itemId }) },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: { menuItem: { select: { name: true } } },
    });
  }
}
