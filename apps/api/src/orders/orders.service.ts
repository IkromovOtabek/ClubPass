import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  LedgerAccount,
  LedgerType,
  OrderPayMethod,
  OrderStatus,
  SessionPayMode,
  SessionStatus,
  type Order,
  type Prisma,
  type Session,
} from '@prisma/client';
import {
  ServerToAgentEvent,
  type OrderActionInput,
  type MyOrderView,
  type OrderCreatePayload,
  type OrdersQuery,
  type OrderView,
  type StaffOrderCreateInput,
} from '@clubpass/shared';
import { randomUUID } from 'node:crypto';
import type { Env } from '../config/env';
import { ShiftsService } from '../cash/shifts.service';
import { CatalogService } from '../catalog/catalog.service';
import { InventoryService } from '../catalog/inventory.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { WalletService } from '../wallet/wallet.service';

const orderInclude = {
  items: true,
  pc: { select: { number: true } },
} satisfies Prisma.OrderInclude;
type OrderWithItems = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

/**
 * Bar buyurtmalari. Mijoz kompyuterdan (agent orqali) yoki xodim admin paneldan
 * (PC'dagi faol sessiya uchun, `createdById`) yozadi:
 * - WALLET — darhol hamyondan `ORDER_CHARGE`, bekor qilinsa `REFUND`;
 * - CASH — admin olib borganda naqd oladi va "to'landi" deb belgilaydi (joriy smenaga).
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wallets: WalletService,
    private readonly shifts: ShiftsService,
    private readonly realtime: RealtimeService,
    private readonly clock: ClockService,
    private readonly loyalty: LoyaltyService,
    private readonly inventory: InventoryService,
    private readonly catalog: CatalogService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Agentdan: faqat shu PC'dagi faol sessiya davomida. */
  async createFromAgent(pcId: string, input: OrderCreatePayload): Promise<OrderView> {
    const session = await this.prisma.session.findFirst({
      where: { id: input.sessionId, pcId, status: SessionStatus.ACTIVE },
    });
    if (!session) throw new ConflictException("Faol sessiya yo'q");
    if (input.payMethod === OrderPayMethod.WALLET && session.payMode !== SessionPayMode.WALLET) {
      throw new BadRequestException("Naqd sessiyada hamyondan to'lab bo'lmaydi");
    }
    return this.createForSession(session, input.payMethod, input.items, input.note ?? null, null);
  }

  /**
   * Xodim (admin panel) PC'dagi faol sessiya mijoziga buyurtma yozadi.
   * To'lov sessiya turidan: hamyon sessiyasi — hamyondan, naqd/bepul — naqd (keyin "to'landi").
   */
  async createByStaff(
    clubId: string,
    pcId: string,
    staffUserId: string,
    input: StaffOrderCreateInput,
  ): Promise<OrderView> {
    const session = await this.prisma.session.findFirst({
      where: { pcId, clubId, status: SessionStatus.ACTIVE },
    });
    if (!session) throw new ConflictException("Bu kompyuterda faol sessiya yo'q");
    const payMethod =
      session.payMode === SessionPayMode.WALLET ? OrderPayMethod.WALLET : OrderPayMethod.CASH;
    return this.createForSession(session, payMethod, input.items, input.note ?? null, staffUserId);
  }

  private async createForSession(
    session: Session,
    payMethod: OrderPayMethod,
    items: { menuItemId: string; qty: number }[],
    note: string | null,
    createdById: string | null,
  ): Promise<OrderView> {
    const pcId = session.pcId;
    // Bir mahsulot bir necha qatorda kelsa — qo'shiladi
    const qtyById = new Map<string, number>();
    for (const i of items) qtyById.set(i.menuItemId, (qtyById.get(i.menuItemId) ?? 0) + i.qty);
    const menuItems = await this.prisma.menuItem.findMany({
      where: {
        id: { in: [...qtyById.keys()] },
        clubId: session.clubId,
        isActive: true,
        category: { isActive: true },
      },
    });
    if (menuItems.length !== qtyById.size) {
      throw new BadRequestException("Menyuda yo'q yoki sotuvdan olingan mahsulot bor");
    }
    const lines = menuItems.map((m) => ({
      menuItemId: m.id,
      name: m.name,
      price: m.price,
      qty: qtyById.get(m.id)!,
    }));
    const total = lines.reduce((sum, l) => sum + l.price * BigInt(l.qty), 0n);
    const id = randomUUID();
    const now = this.clock.now();
    let soldOut = false;

    const order = await this.prisma.$transaction(async (tx) => {
      const created = await tx.order.create({
        data: {
          id,
          clubId: session.clubId,
          pcId,
          sessionId: session.id,
          userId: session.userId,
          payMethod,
          total,
          note,
          createdById,
          paidAt: payMethod === OrderPayMethod.WALLET ? now : null,
          items: { create: lines },
        },
        include: orderInclude,
      });
      // Ombor: chiqim (yetmasa — butun buyurtma bekor)
      soldOut = await this.inventory.reserve(
        tx,
        session.clubId,
        id,
        lines.map((l) => ({ menuItemId: l.menuItemId, qty: l.qty })),
      );
      if (payMethod === OrderPayMethod.WALLET) {
        const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId: session.userId! } });
        // Avval bonus, keyin asosiy hisob
        await this.wallets.charge(
          {
            walletId: wallet.id,
            amount: total,
            type: LedgerType.ORDER_CHARGE,
            refId: id,
            clubId: session.clubId,
            idempotencyKey: 'order:' + id,
          },
          tx,
        );
      }
      return created;
    });
    // Biror mahsulot tugadi — agentlar menyuni yangilaydi
    if (soldOut) this.catalog.changed(order.clubId);
    return this.publish(order);
  }

  async list(clubId: string, query: OrdersQuery) {
    const { status, sessionId, limit } = query;
    const orders = await this.prisma.order.findMany({
      where: { clubId, ...(status && { status }), ...(sessionId && { sessionId }) },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: orderInclude,
    });
    return orders.map(toView);
  }

  /** Sessiya buyurtmalari (eskisi birinchi) — agent qayta ulanganda ro'yxatini tiklash uchun */
  async forSession(sessionId: string): Promise<OrderView[]> {
    const orders = await this.prisma.order.findMany({
      where: { sessionId },
      orderBy: { createdAt: 'asc' },
      take: 50,
      include: orderInclude,
    });
    return orders.map(toView);
  }

  /** Mini App «Buyurtmalarim»: mijozning barcha klublardagi buyurtmalari (yangisi birinchi). */
  async listForUser(userId: string, limit: number): Promise<MyOrderView[]> {
    const orders = await this.prisma.order.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: { ...orderInclude, club: { select: { name: true } } },
    });
    return orders.map((o) => ({ ...toView(o), clubName: o.club.name }));
  }

  async act(clubId: string, orderId: string, input: OrderActionInput): Promise<OrderView> {
    const order = await this.prisma.order.findFirst({ where: { id: orderId, clubId } });
    if (!order) throw new NotFoundException('Buyurtma topilmadi');

    switch (input.action) {
      case 'accept':
        await this.transition(orderId, [OrderStatus.NEW], { status: OrderStatus.ACCEPTED });
        break;
      case 'deliver':
        await this.transition(orderId, [OrderStatus.NEW, OrderStatus.ACCEPTED], {
          status: OrderStatus.DELIVERED,
        });
        // Keshbek — yetkazilgandan keyin (bekor qilinadigan buyurtmaga berilmaydi)
        if (order.payMethod === OrderPayMethod.WALLET) await this.loyalty.cashbackForOrder(orderId);
        break;
      case 'pay': {
        if (order.payMethod !== OrderPayMethod.CASH) {
          throw new ConflictException("Bu buyurtma hamyondan to'langan");
        }
        await this.prisma.$transaction(async (tx) => {
          const shift = await this.shifts.lockOpen(tx, clubId);
          const res = await tx.order.updateMany({
            where: { id: orderId, paidAt: null, status: { not: OrderStatus.CANCELLED } },
            data: { paidAt: this.clock.now(), shiftId: shift.id },
          });
          if (res.count !== 1) {
            throw new ConflictException("Buyurtma allaqachon to'langan yoki bekor qilingan");
          }
        });
        break;
      }
      case 'cancel':
        await this.cancel(order.id, order.payMethod, order.paidAt, input.reason);
        break;
    }
    return this.publish(
      await this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: orderInclude }),
    );
  }

  /** Hamyon to'lovi qaytariladi. Yetkazilgan naqd qarz bekor qilinsa mahsulot qaytarilmaydi. */
  private async cancel(
    orderId: string,
    payMethod: OrderPayMethod,
    paidAt: Date | null,
    reason?: string,
  ) {
    if (payMethod === OrderPayMethod.CASH && paidAt) {
      throw new ConflictException("Naqd to'langan buyurtmani bekor qilib bo'lmaydi");
    }
    const restocked = await this.prisma.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<{ status: OrderStatus }[]>`
        SELECT "status" FROM "Order" WHERE "id" = ${orderId}::uuid FOR UPDATE`;
      const statuses: OrderStatus[] = [OrderStatus.NEW, OrderStatus.ACCEPTED];
      if (payMethod === OrderPayMethod.CASH) statuses.push(OrderStatus.DELIVERED);
      const res = await tx.order.updateMany({
        where: {
          id: orderId,
          status: { in: statuses },
          ...(payMethod === OrderPayMethod.CASH && { paidAt: null }),
        },
        data: { status: OrderStatus.CANCELLED, cancelReason: reason ?? null },
      });
      if (res.count !== 1)
        throw new ConflictException("Buyurtmani bu holatda bekor qilib bo'lmaydi");
      if (payMethod === OrderPayMethod.WALLET) {
        const o = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
        const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId: o.userId! } });
        // Qaysi hisobdan yechilgan bo'lsa, o'shanga qaytadi (bonus — bonusga)
        await this.wallets.refundCharge(
          wallet.id,
          'order:' + orderId,
          'order:' + orderId + ':refund',
          tx,
        );
        await this.returnToHold(tx, o, wallet.id);
      }
      return current?.status !== OrderStatus.DELIVERED && this.inventory.release(tx, orderId);
    });
    if (restocked) {
      const o = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId } });
      this.catalog.changed(o.clubId);
    }
  }

  /**
   * Glavniyda mahalliy hamyon — faqat shu sessiyaga ajratilgan cho'ntak. Sessiya tugagan bo'lsa pul
   * unda qolmaydi: mijozga bulutdagi hamyonda qaytadi (holat sinxronda ketadi).
   */
  private async returnToHold(tx: Prisma.TransactionClient, o: Order, walletId: string) {
    if (!o.sessionId || !this.config.get('OFFLINE_MODE', { infer: true })) return;
    const session = await tx.session.findUnique({ where: { id: o.sessionId } });
    if (session?.status === SessionStatus.ACTIVE) return;
    const key = 'order:' + o.id + ':refund';
    const back = await tx.ledgerEntry.findMany({
      where: { walletId, idempotencyKey: { in: [key, key + ':bonus'] } },
    });
    const sum = (account: LedgerAccount) =>
      back.filter((e) => e.account === account).reduce((s, e) => s + e.amount, 0n);
    await this.wallets.applySplit(
      { walletId, clubId: o.clubId, type: LedgerType.HOLD, refId: o.sessionId, idempotencyKey: key + ':hold' },
      { main: -sum(LedgerAccount.MAIN), bonus: -sum(LedgerAccount.BONUS) },
      tx,
    );
  }

  private async transition(
    orderId: string,
    from: OrderStatus[],
    data: Prisma.OrderUpdateManyMutationInput,
  ) {
    const res = await this.prisma.order.updateMany({
      where: { id: orderId, status: { in: from } },
      data,
    });
    if (res.count !== 1) throw new ConflictException('Buyurtma bu holatda emas');
  }

  private publish(order: OrderWithItems): OrderView {
    const view = toView(order);
    this.realtime.toAgent(order.pcId, ServerToAgentEvent.OrderUpdated, view);
    this.realtime.orderUpdated(view);
    return view;
  }
}

function toView(o: OrderWithItems): OrderView {
  return {
    id: o.id,
    pcId: o.pcId,
    pcNumber: o.pc.number,
    clubId: o.clubId,
    sessionId: o.sessionId,
    status: o.status,
    payMethod: o.payMethod,
    total: o.total.toString(),
    paid: o.paidAt !== null,
    note: o.note,
    cancelReason: o.cancelReason,
    items: o.items.map((i) => ({ name: i.name, price: i.price.toString(), qty: i.qty })),
    byStaff: o.createdById !== null,
    createdAt: o.createdAt.toISOString(),
  };
}
