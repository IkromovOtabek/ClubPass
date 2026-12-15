import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LedgerType, SessionStatus } from '@prisma/client';
import type { OrderView } from '@clubpass/shared';
import { randomInt, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { FakeAgent } from '../scripts/fake-agent.lib';
import { AppModule } from '../src/app.module';
import { BillingService } from '../src/billing/billing.service';
import { ClockService } from '../src/infra/infra.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { hashAgentKey } from '../src/realtime/agent-key';
import { setupApp } from '../src/setup-app';
import { WalletService } from '../src/wallet/wallet.service';
import { buildInitData, createClubWithStaff } from './factories';

class FakeClock extends ClockService {
  private t = Date.now();
  override now(): Date {
    return new Date(this.t);
  }
  advance(ms: number): void {
    this.t += ms;
  }
}

function waitFor<T = unknown>(agent: FakeAgent, event: string, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(event + ' kutildi, kelmadi')), timeoutMs);
    agent.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

const PER_MIN = 100n; // 6000 tiyin / soat

describe("Naqd sessiya, kassa smenasi, o'yinlar katalogi va bar buyurtmalari (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let billing: BillingService;
  let wallets: WalletService;
  let clock: FakeClock;
  let serverUrl: string;
  let http: ReturnType<typeof request>;
  const agents: FakeAgent[] = [];

  beforeAll(async () => {
    clock = new FakeClock();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.listen(0);
    const { port } = app.getHttpServer().address() as AddressInfo;
    serverUrl = 'http://127.0.0.1:' + port;
    prisma = app.get(PrismaService);
    billing = app.get(BillingService);
    wallets = app.get(WalletService);
    http = request(app.getHttpServer());
  });

  afterEach(async () => {
    for (const a of agents.splice(0)) a.disconnect();
    await prisma.session.updateMany({
      where: { status: SessionStatus.ACTIVE },
      data: { status: SessionStatus.FORCE_ENDED, endReason: 'TEST_CLEANUP' },
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  async function setup(role: 'OWNER' | 'CASHIER' = 'OWNER') {
    const { club, login, password } = await createClubWithStaff(prisma, role);
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    await prisma.tariff.create({ data: { zoneId: zone.id, name: 'Kun', pricePerHour: 6_000n } });
    const agentKey = 'test-agent-' + randomUUID();
    const pc = await prisma.pc.create({
      data: { clubId: club.id, zoneId: zone.id, number: 3, agentKeyHash: hashAgentKey(agentKey) },
    });
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (res.body.accessToken as string) };
    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    const qr = waitFor(agent, 'qr');
    await agent.connect();
    await qr;
    return { club, pc, auth, agent, agentKey, base: '/clubs/' + club.id };
  }

  async function nextMinute() {
    clock.advance(60_000);
    return billing.processDue();
  }

  async function menu(base: string, auth: Record<string, string>) {
    const cat = await http
      .post(base + '/menu/categories')
      .set(auth)
      .send({ name: 'Ichimliklar' })
      .expect(201);
    const cola = await http
      .post(base + '/menu/items')
      .set(auth)
      .send({ categoryId: cat.body.id, name: 'Cola 0.5', price: '1200000' })
      .expect(201);
    const chips = await http
      .post(base + '/menu/items')
      .set(auth)
      .send({ categoryId: cat.body.id, name: 'Chips', price: '800000' })
      .expect(201);
    return { cola: cola.body.id as string, chips: chips.body.id as string };
  }

  /** QR orqali hamyon sessiyasi */
  async function walletSession(agent: FakeAgent, balance: bigint) {
    const tgId = randomInt(1, 2 ** 47);
    const tma = { Authorization: 'tma ' + buildInitData({ id: tgId, first_name: 'M' }) };
    const me = await http.get('/me').set(tma).expect(200);
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: me.body.id } });
    await wallets.credit({ walletId: wallet.id, amount: balance, type: LedgerType.TOPUP });
    await http
      .get('/sessions/qr/' + agent.qr!.token)
      .set(tma)
      .expect(200);
    const unlocked = waitFor(agent, 'unlocked');
    await http.post('/sessions/start').set(tma).send({ token: agent.qr!.token }).expect(201);
    await unlocked;
    return { walletId: wallet.id, tma };
  }

  describe('naqd sessiya va smena', () => {
    it("smena bo'lmasa ochilmaydi; daqiqalar hamyonsiz hisoblanadi; smena jami to'g'ri", async () => {
      const { pc, auth, agent, base } = await setup('CASHIER');
      await http
        .post(base + '/pcs/' + pc.id + '/cash-session')
        .set(auth)
        .send({})
        .expect(409);

      const shift = await http
        .post(base + '/shifts')
        .set(auth)
        .send({ openingCash: '5000000' })
        .expect(201);
      await http
        .post(base + '/shifts')
        .set(auth)
        .send({})
        .expect(409); // bitta ochiq smena

      const unlocked = waitFor<{ payMode: string }>(agent, 'unlocked');
      const s = await http
        .post(base + '/pcs/' + pc.id + '/cash-session')
        .set(auth)
        .send({})
        .expect(201);
      expect((await unlocked).payMode).toBe('CASH');
      expect(s.body).toMatchObject({
        payMode: 'CASH',
        userId: null,
        totalCharged: String(PER_MIN),
      });

      for (let i = 0; i < 3; i++) {
        const tick = waitFor(agent, 'tick');
        expect((await nextMinute()).charged).toBe(1);
        await tick;
      }
      expect(await prisma.ledgerEntry.count({ where: { refId: s.body.id } })).toBe(0);

      // Ochiq naqd sessiya bilan smena yopilmaydi
      await http
        .post(base + '/shifts/' + shift.body.id + '/close')
        .set(auth)
        .send({ countedCash: '0' })
        .expect(409);

      const ended = await http
        .post(base + '/pcs/' + pc.id + '/session/end')
        .set(auth)
        .expect(200);
      expect(ended.body.totalCharged).toBe(String(PER_MIN * 4n));

      const current = await http
        .get(base + '/shifts/current')
        .set(auth)
        .expect(200);
      expect(current.body).toMatchObject({
        cashSessions: String(PER_MIN * 4n),
        cashSessionCount: 1,
        expectedCash: String(5_000_000n + PER_MIN * 4n),
      });

      // Farq bor — izohsiz yopilmaydi
      const noNote = await http
        .post(base + '/shifts/' + shift.body.id + '/close')
        .set(auth)
        .send({ countedCash: String(5_000_000n + PER_MIN * 4n - 100n) })
        .expect(400);
      expect(noNote.body).toMatchObject({ code: 'SHIFT_DIFF_NOTE_REQUIRED' });
      const closed = await http
        .post(base + '/shifts/' + shift.body.id + '/close')
        .set(auth)
        .send({ countedCash: String(5_000_000n + PER_MIN * 4n - 100n), note: 'tanga yetmadi' })
        .expect(200);
      expect(closed.body).toMatchObject({ difference: '-100', countedCash: '5000300' });
      const diffAudit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'shifts.cashDifference', targetId: shift.body.id },
      });
      expect(diffAudit).toMatchObject({ suspicious: true, reason: 'tanga yetmadi' });
      expect(
        (
          await http
            .get(base + '/shifts/current')
            .set(auth)
            .expect(200)
        ).body,
      ).toEqual({});
    });

    it('oldindan kelishilgan daqiqalar tugasa PREPAID_OVER bilan qulflanadi', async () => {
      const { pc, auth, agent, base } = await setup();
      await http
        .post(base + '/shifts')
        .set(auth)
        .send({})
        .expect(201);
      const unlocked = waitFor(agent, 'unlocked');
      await http
        .post(base + '/pcs/' + pc.id + '/cash-session')
        .set(auth)
        .send({ prepaidMinutes: 2 })
        .expect(201);
      await unlocked;
      expect((await nextMinute()).charged).toBe(1);
      const ended = waitFor<{ reason: string }>(agent, 'ended');
      expect((await nextMinute()).ended).toBe(1);
      expect((await ended).reason).toBe('PREPAID_OVER');
      const s = await prisma.session.findFirstOrThrow({ where: { pcId: pc.id } });
      expect(s.totalCharged).toBe(PER_MIN * 2n);
    });

    it('summa bilan ochilsa daqiqalar tarifdan hisoblanadi va agentga summa boradi', async () => {
      const { pc, auth, agent, base } = await setup('CASHIER');
      await http
        .post(base + '/shifts')
        .set(auth)
        .send({})
        .expect(201);
      // Bir daqiqaga yetmaydi; daqiqa va summa birga — 400
      await http
        .post(base + '/pcs/' + pc.id + '/cash-session')
        .set(auth)
        .send({ prepaidAmount: String(PER_MIN - 1n) })
        .expect(400);
      await http
        .post(base + '/pcs/' + pc.id + '/cash-session')
        .set(auth)
        .send({ prepaidAmount: '10000', prepaidMinutes: 5 })
        .expect(400);

      const unlocked = waitFor<{ prepaidMinutes: number; prepaidAmount: string }>(
        agent,
        'unlocked',
      );
      const s = await http
        .post(base + '/pcs/' + pc.id + '/cash-session')
        .set(auth)
        .send({ prepaidAmount: String(PER_MIN * 3n + 50n) })
        .expect(201);
      expect(s.body).toMatchObject({
        prepaidMinutes: 3,
        prepaidAmount: String(PER_MIN * 3n + 50n),
      });
      const start = await unlocked;
      expect(start).toMatchObject({ prepaidMinutes: 3, prepaidAmount: String(PER_MIN * 3n + 50n) });
    });
  });

  describe("o'yinlar katalogi va menyu", () => {
    it("o'zgarish agentga catalog.updated; catalog.get faqat faollarini beradi", async () => {
      const { auth, agent, base } = await setup();
      const updated = waitFor(agent, 'catalog.updated');
      const game = await http
        .post(base + '/games')
        .set(auth)
        .send({ name: 'CS2', exePath: 'C:\\Games\\CS2\\cs2.exe', sortOrder: 1 })
        .expect(201);
      await updated;
      await http
        .post(base + '/games')
        .set(auth)
        .send({ name: 'Dota 2', exePath: 'C:\\Games\\dota2.exe', groupName: 'MOBA' })
        .expect(201);
      await http
        .post(base + '/games')
        .set(auth)
        .send({ name: 'CS2', exePath: 'C:\\x.exe' })
        .expect(409);
      await http
        .post(base + '/games')
        .set(auth)
        .send({ name: 'Yomon', exePath: 'cs2' })
        .expect(400);
      await http
        .patch(base + '/games/' + game.body.id)
        .set(auth)
        .send({ isActive: false })
        .expect(200);
      await menu(base, auth);

      const catalog = await agent.catalog();
      expect(catalog?.games.map((g) => g.name)).toEqual(['Dota 2']);
      expect(catalog?.games[0]?.group).toBe('MOBA');
      expect(catalog?.menu[0]).toMatchObject({ name: 'Ichimliklar' });
      expect(catalog?.menu[0]!.items.map((i) => i.name)).toEqual(['Chips', 'Cola 0.5']);
    });

    it("kassir katalogni o'zgartira olmaydi", async () => {
      const { auth, base } = await setup('CASHIER');
      await http
        .post(base + '/games')
        .set(auth)
        .send({ name: 'CS2', exePath: 'C:\\cs2.exe' })
        .expect(403);
      await http
        .post(base + '/menu/categories')
        .set(auth)
        .send({ name: 'X' })
        .expect(403);
    });
  });

  describe('buyurtmalar', () => {
    it('hamyondan: darhol yechiladi, bekor qilinsa qaytadi; admin va agentga xabar', async () => {
      const { auth, agent, base } = await setup();
      const { cola, chips } = await menu(base, auth);
      const { walletId } = await walletSession(agent, 5_000_000n);
      const before = (await prisma.wallet.findUniqueOrThrow({ where: { id: walletId } })).balance;

      const res = await agent.order({
        payMethod: 'WALLET',
        items: [
          { menuItemId: cola, qty: 2 },
          { menuItemId: chips, qty: 1 },
          { menuItemId: cola, qty: 1 },
        ],
        note: 'muzli',
      });
      expect(res.ok).toBe(true);
      expect(res.order).toMatchObject({ total: '4400000', paid: true, status: 'NEW', pcNumber: 3 });
      const after = (await prisma.wallet.findUniqueOrThrow({ where: { id: walletId } })).balance;
      expect(before - after).toBe(4_400_000n);

      const list = await http
        .get(base + '/orders?status=NEW')
        .set(auth)
        .expect(200);
      expect(list.body).toHaveLength(1);

      const id = res.order!.id;
      const accepted = waitFor<OrderView>(agent, 'order.updated');
      await http
        .post(base + '/orders/' + id + '/action')
        .set(auth)
        .send({ action: 'accept' })
        .expect(200);
      expect((await accepted).status).toBe('ACCEPTED');
      await http
        .post(base + '/orders/' + id + '/action')
        .set(auth)
        .send({ action: 'pay' })
        .expect(409);

      await http
        .post(base + '/orders/' + id + '/action')
        .set(auth)
        .send({ action: 'cancel', reason: 'tugagan' })
        .expect(200);
      expect((await prisma.wallet.findUniqueOrThrow({ where: { id: walletId } })).balance).toBe(
        before,
      );
      await http
        .post(base + '/orders/' + id + '/action')
        .set(auth)
        .send({ action: 'cancel', reason: 'Mijoz rad etdi' })
        .expect(409);
    });

    it("balans yetmasa yoki mahsulot nofaol bo'lsa buyurtma qabul qilinmaydi", async () => {
      const { club, auth, agent, base } = await setup();
      const { cola } = await menu(base, auth);
      await walletSession(agent, 1_600_000n); // 15 daqiqa uchun yetadi, 2 ta cola uchun yetmaydi
      expect(
        (await agent.order({ payMethod: 'WALLET', items: [{ menuItemId: cola, qty: 2 }] })).status,
      ).toBe(402);
      await http
        .patch(base + '/menu/items/' + cola)
        .set(auth)
        .send({ isActive: false })
        .expect(200);
      expect(
        (await agent.order({ payMethod: 'CASH', items: [{ menuItemId: cola, qty: 1 }] })).status,
      ).toBe(400);
      expect(await prisma.order.count({ where: { clubId: club.id } })).toBe(0);
    });

    it("naqd: smenaga yoziladi; to'lanmagan naqd buyurtma smena yopilishiga to'sqinlik qiladi", async () => {
      const { pc, auth, agent, base } = await setup();
      const { chips } = await menu(base, auth);
      const shift = await http
        .post(base + '/shifts')
        .set(auth)
        .send({})
        .expect(201);
      const unlocked = waitFor(agent, 'unlocked');
      await http
        .post(base + '/pcs/' + pc.id + '/cash-session')
        .set(auth)
        .send({})
        .expect(201);
      await unlocked;

      // Naqd sessiyada hamyondan to'lab bo'lmaydi
      expect(
        (await agent.order({ payMethod: 'WALLET', items: [{ menuItemId: chips, qty: 1 }] })).status,
      ).toBe(400);
      // .NET agent izohsiz buyurtmada note: null yuboradi
      const res = await agent.order({
        payMethod: 'CASH',
        items: [{ menuItemId: chips, qty: 3 }],
        note: null,
      });
      expect(res.order).toMatchObject({ total: '2400000', paid: false });

      await http
        .post(base + '/pcs/' + pc.id + '/session/end')
        .set(auth)
        .expect(200);
      await http
        .post(base + '/shifts/' + shift.body.id + '/close')
        .set(auth)
        .send({ countedCash: '0' })
        .expect(409);

      const id = res.order!.id;
      await http
        .post(base + '/orders/' + id + '/action')
        .set(auth)
        .send({ action: 'deliver' })
        .expect(200);
      await http
        .post(base + '/orders/' + id + '/action')
        .set(auth)
        .send({ action: 'pay' })
        .expect(200);
      await http
        .post(base + '/orders/' + id + '/action')
        .set(auth)
        .send({ action: 'pay' })
        .expect(409);
      await http
        .post(base + '/orders/' + id + '/action')
        .set(auth)
        .send({ action: 'cancel', reason: 'Mijoz rad etdi' })
        .expect(409);

      const closed = await http
        .post(base + '/shifts/' + shift.body.id + '/close')
        .set(auth)
        .send({ countedCash: String(2_400_000n + PER_MIN) })
        .expect(200);
      expect(closed.body).toMatchObject({
        cashOrders: '2400000',
        cashSessions: String(PER_MIN),
        difference: '0',
      });
    });

    it("admin PC'dagi hamyon mijoziga yozadi: hamyondan yechiladi, agentga va «Buyurtmalarim»ga boradi", async () => {
      const { club, pc, auth, agent, base } = await setup('CASHIER');
      // Kassir menyuni o'zgartira olmaydi — mahsulot bazada tayyorlanadi
      const cat = await prisma.menuCategory.create({ data: { clubId: club.id, name: 'Ichimlik' } });
      const { id: cola } = await prisma.menuItem.create({
        data: { clubId: club.id, categoryId: cat.id, name: 'Cola 0.5', price: 1_200_000n },
      });

      // Sessiya yo'q — 409
      await http
        .post(base + '/pcs/' + pc.id + '/orders')
        .set(auth)
        .send({ items: [{ menuItemId: cola, qty: 1 }] })
        .expect(409);

      const { walletId, tma } = await walletSession(agent, 5_000_000n);
      const before = (await prisma.wallet.findUniqueOrThrow({ where: { id: walletId } })).balance;
      const pushed = waitFor<OrderView>(agent, 'order.updated');
      const res = await http
        .post(base + '/pcs/' + pc.id + '/orders')
        .set(auth)
        .send({ items: [{ menuItemId: cola, qty: 2 }], note: 'stolga' })
        .expect(201);
      expect(res.body).toMatchObject({
        payMethod: 'WALLET',
        paid: true,
        byStaff: true,
        total: '2400000',
        note: 'stolga',
        pcNumber: 3,
      });
      expect((await pushed).id).toBe(res.body.id);
      const after = (await prisma.wallet.findUniqueOrThrow({ where: { id: walletId } })).balance;
      expect(before - after).toBe(2_400_000n);

      // Ommaviy yopish ro'yxati: sessiya bo'yicha filtr
      const bySession = await http
        .get(base + '/orders?sessionId=' + res.body.sessionId)
        .set(auth)
        .expect(200);
      expect(bySession.body.map((o: OrderView) => o.id)).toEqual([res.body.id]);
      const other = await http
        .get(base + '/orders?sessionId=' + randomUUID())
        .set(auth)
        .expect(200);
      expect(other.body).toHaveLength(0);

      // Mini App «Buyurtmalarim»
      const mine = await http.get('/me/orders').set(tma).expect(200);
      expect(mine.body).toHaveLength(1);
      expect(mine.body[0]).toMatchObject({ id: res.body.id, byStaff: true, clubName: club.name });
      await http.get('/me/orders').expect(401);

      const audit = await prisma.auditLog.findFirst({
        where: { clubId: club.id, action: 'orders.createByStaff' },
      });
      expect(audit).not.toBeNull();
    });

    it("admin buyurtmasi naqd sessiyada naqd; boshqa klub PC'si, noto'g'ri tana va tokensiz rad etiladi", async () => {
      const { pc, auth, agent, agentKey, base } = await setup();
      const { chips } = await menu(base, auth);
      await http.post(base + '/shifts').set(auth).send({}).expect(201);
      const unlocked = waitFor(agent, 'unlocked');
      await http
        .post(base + '/pcs/' + pc.id + '/cash-session')
        .set(auth)
        .send({})
        .expect(201);
      await unlocked;

      const res = await http
        .post(base + '/pcs/' + pc.id + '/orders')
        .set(auth)
        .send({ items: [{ menuItemId: chips, qty: 1 }] })
        .expect(201);
      expect(res.body).toMatchObject({ payMethod: 'CASH', paid: false, byStaff: true });

      // Agent o'zi yozgani — byStaff false
      const own = await agent.order({ payMethod: 'CASH', items: [{ menuItemId: chips, qty: 1 }] });
      expect(own.order).toMatchObject({ byStaff: false });

      // Agent qayta ulanganda sessiya buyurtmalari (uzilishda yozilganlari ham) qayta keladi
      agent.disconnect();
      const again = new FakeAgent({ serverUrl, agentKey, timers: false });
      agents.push(again);
      const resent: OrderView[] = [];
      again.on('order.updated', (o: OrderView) => resent.push(o));
      const resync = waitFor(again, 'unlocked');
      await again.connect();
      await resync;
      await vi.waitFor(() => expect(resent).toHaveLength(2));
      expect(resent.map((o) => o.id)).toEqual([res.body.id, own.order!.id]);

      await http
        .post(base + '/pcs/' + pc.id + '/orders')
        .set(auth)
        .send({ items: [] })
        .expect(400);
      await http
        .post(base + '/pcs/' + pc.id + '/orders')
        .send({ items: [{ menuItemId: chips, qty: 1 }] })
        .expect(401);

      // Boshqa klub xodimi bu PC'ga yoza olmaydi
      const stranger = await setup();
      await http
        .post(stranger.base + '/pcs/' + pc.id + '/orders')
        .set(stranger.auth)
        .send({ items: [{ menuItemId: chips, qty: 1 }] })
        .expect(404);
      await http
        .post(base + '/pcs/' + pc.id + '/orders')
        .set(stranger.auth)
        .send({ items: [{ menuItemId: chips, qty: 1 }] })
        .expect(403);
    });
  });
});
