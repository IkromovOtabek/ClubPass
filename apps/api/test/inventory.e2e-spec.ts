import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LedgerType, SessionStatus } from '@prisma/client';
import { randomInt, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { FakeAgent } from '../scripts/fake-agent.lib';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { hashAgentKey } from '../src/realtime/agent-key';
import { setupApp } from '../src/setup-app';
import { WalletService } from '../src/wallet/wallet.service';
import { buildInitData, createClubWithStaff } from './factories';

function waitFor<T = unknown>(agent: FakeAgent, event: string, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(event + ' kutildi, kelmadi')), timeoutMs);
    agent.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

describe('Bar ombori va combo (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let wallets: WalletService;
  let serverUrl: string;
  let http: ReturnType<typeof request>;
  const agents: FakeAgent[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.listen(0);
    const { port } = app.getHttpServer().address() as AddressInfo;
    serverUrl = 'http://127.0.0.1:' + port;
    prisma = app.get(PrismaService);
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

  async function setup() {
    const { club, user, login, password } = await createClubWithStaff(prisma, 'OWNER');
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    await prisma.tariff.create({ data: { zoneId: zone.id, name: 'Kun', pricePerHour: 6_000n } });
    const agentKey = 'test-agent-' + randomUUID();
    await prisma.pc.create({
      data: { clubId: club.id, zoneId: zone.id, number: 1, agentKeyHash: hashAgentKey(agentKey) },
    });
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (res.body.accessToken as string) };
    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    const qr = waitFor(agent, 'qr');
    await agent.connect();
    await qr;
    // Kassir — shu klubda
    const cashier = await createClubWithStaff(prisma, 'CASHIER');
    await prisma.staff.create({
      data: { clubId: club.id, userId: cashier.user.id, role: 'CASHIER' },
    });
    const ct = await http
      .post('/auth/admin/login')
      .send({ login: cashier.login, password: cashier.password })
      .expect(200);
    const cashierAuth = { Authorization: 'Bearer ' + (ct.body.accessToken as string) };
    return { club, user, auth, cashierAuth, agent, base: '/clubs/' + club.id };
  }

  async function walletSession(agent: FakeAgent) {
    const tgId = randomInt(1, 2 ** 47);
    const tma = { Authorization: 'tma ' + buildInitData({ id: tgId, first_name: 'M' }) };
    const me = await http.get('/me').set(tma).expect(200);
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: me.body.id } });
    await wallets.credit({ walletId: wallet.id, amount: 10_000_000n, type: LedgerType.TOPUP });
    await http
      .get('/sessions/qr/' + agent.qr!.token)
      .set(tma)
      .expect(200);
    const unlocked = waitFor(agent, 'unlocked');
    await http.post('/sessions/start').set(tma).send({ token: agent.qr!.token }).expect(201);
    await unlocked;
  }

  const stockOf = async (id: string) =>
    (await prisma.menuItem.findUniqueOrThrow({ where: { id } })).stock;

  it("qoldiq: buyurtmada kamayadi, yetmasa rad, tugasa menyudan yo'qoladi, bekorda qaytadi", async () => {
    const { auth, cashierAuth, agent, base } = await setup();
    const cat = await http
      .post(base + '/menu/categories')
      .set(auth)
      .send({ name: 'Ichimlik' })
      .expect(201);
    const cola = await http
      .post(base + '/menu/items')
      .set(auth)
      .send({ categoryId: cat.body.id, name: 'Cola', price: '1000000', stock: 3, lowStockAt: 1 })
      .expect(201);
    expect(cola.body).toMatchObject({ stock: 3, lowStockAt: 1 });
    const tea = await http
      .post(base + '/menu/items')
      .set(auth)
      .send({ categoryId: cat.body.id, name: 'Choy', price: '300000' })
      .expect(201);
    expect(tea.body.stock).toBeNull();
    await walletSession(agent);

    expect(
      (await agent.order({ payMethod: 'WALLET', items: [{ menuItemId: cola.body.id, qty: 2 }] }))
        .ok,
    ).toBe(true);
    expect(await stockOf(cola.body.id)).toBe(1);
    const fail = await agent.order({
      payMethod: 'WALLET',
      items: [{ menuItemId: cola.body.id, qty: 2 }],
    });
    expect(fail.ok).toBe(false);
    expect(await stockOf(cola.body.id)).toBe(1);

    // Oxirgisi sotildi — agent menyusidan yo'qoladi (hisoblanmaydigan choy qoladi)
    const updated = waitFor(agent, 'catalog.updated');
    const last = await agent.order({
      payMethod: 'WALLET',
      items: [
        { menuItemId: cola.body.id, qty: 1 },
        { menuItemId: tea.body.id, qty: 5 },
      ],
    });
    expect(last.ok).toBe(true);
    await updated;
    const catalog = await agent.catalog();
    expect(catalog?.menu[0]?.items.map((i) => i.name)).toEqual(['Choy']);

    // Bekor — qaytadi, menyuga qaytadi
    await http
      .post(base + '/orders/' + last.order!.id + '/action')
      .set(cashierAuth)
      .send({ action: 'cancel', reason: 'Mijoz rad etdi' })
      .expect(200);
    expect(await stockOf(cola.body.id)).toBe(1);
    expect((await agent.catalog())?.menu[0]?.items.map((i) => i.name)).toEqual(['Choy', 'Cola']);

    // Kirim — kassir; tuzatish — faqat egasi; manfiyga tushmaydi
    const rec = await http
      .post(base + '/menu/items/' + cola.body.id + '/stock')
      .set(cashierAuth)
      .send({ delta: 24, reason: 'RECEIPT', note: 'Yetkazib beruvchi' })
      .expect(201);
    expect(rec.body.stock).toBe(25);
    await http
      .post(base + '/menu/items/' + cola.body.id + '/stock')
      .set(cashierAuth)
      .send({ delta: -1, reason: 'ADJUST', note: 'Buzilgan' })
      .expect(403);
    await http
      .post(base + '/menu/items/' + cola.body.id + '/stock')
      .set(auth)
      .send({ delta: -2, reason: 'ADJUST', note: 'Buzilgan' })
      .expect(201);
    await http
      .post(base + '/menu/items/' + cola.body.id + '/stock')
      .set(auth)
      .send({ delta: -100, reason: 'ADJUST', note: 'Sanoq' })
      .expect(409);
    await http
      .post(base + '/menu/items/' + cola.body.id + '/stock')
      .set(auth)
      .send({ delta: -1, reason: 'RECEIPT' })
      .expect(400);
    await http
      .post(base + '/menu/items/' + tea.body.id + '/stock')
      .set(auth)
      .send({ delta: 5, reason: 'RECEIPT' })
      .expect(400); // hisob o'chiq

    const moves = await http
      .get(base + '/menu/stock-movements')
      .query({ itemId: cola.body.id })
      .set(auth)
      .expect(200);
    expect((moves.body as { reason: string }[]).map((m) => m.reason)).toEqual([
      'ADJUST',
      'RECEIPT',
      'CANCEL',
      'ORDER',
      'ORDER',
      'RECEIPT',
    ]);
    expect(moves.body[0]).toMatchObject({ delta: -2, stockAfter: 23, note: 'Buzilgan' });

    // Hisobni yoqish/o'chirish
    const off = await http
      .patch(base + '/menu/items/' + tea.body.id)
      .set(auth)
      .send({ trackStock: true })
      .expect(200);
    expect(off.body.stock).toBe(0);
  });

  it('combo: tarkibdan kamayadi, biror qismi tugasa combo ham yo‘qoladi; noto‘g‘ri tarkib rad', async () => {
    const { auth, agent, base } = await setup();
    const cat = await http
      .post(base + '/menu/categories')
      .set(auth)
      .send({ name: 'Bar' })
      .expect(201);
    const mk = (name: string, price: string, stock?: number) =>
      http
        .post(base + '/menu/items')
        .set(auth)
        .send({ categoryId: cat.body.id, name, price, ...(stock !== undefined && { stock }) })
        .expect(201);
    const cola = await mk('Cola', '1000000', 5);
    const chips = await mk('Chips', '800000', 2);
    const tea = await mk('Choy', '300000');
    const combo = await http
      .post(base + '/menu/items')
      .set(auth)
      .send({
        categoryId: cat.body.id,
        name: 'Combo: Cola + Chips',
        price: '1500000',
        stock: 10, // combo'da e'tiborga olinmaydi
        components: [
          { itemId: cola.body.id, qty: 1 },
          { itemId: chips.body.id, qty: 1 },
          { itemId: tea.body.id, qty: 1 },
        ],
      })
      .expect(201);
    expect(combo.body.stock).toBeNull();
    expect(combo.body.components).toHaveLength(3);

    // Noto'g'ri: bitta mahsulot, takror, combo ichida combo, begona klub mahsuloti
    await http
      .post(base + '/menu/items')
      .set(auth)
      .send({
        categoryId: cat.body.id,
        name: 'X',
        price: '1',
        components: [{ itemId: cola.body.id, qty: 1 }],
      })
      .expect(400);
    await http
      .post(base + '/menu/items')
      .set(auth)
      .send({
        categoryId: cat.body.id,
        name: 'X2',
        price: '1',
        components: [
          { itemId: combo.body.id, qty: 1 },
          { itemId: cola.body.id, qty: 1 },
        ],
      })
      .expect(400);
    const other = await setup();
    const otherCat = await http
      .post(other.base + '/menu/categories')
      .set(other.auth)
      .send({ name: 'Bar' })
      .expect(201);
    await http
      .post(other.base + '/menu/items')
      .set(other.auth)
      .send({
        categoryId: otherCat.body.id,
        name: 'Begona',
        price: '1',
        components: [
          { itemId: cola.body.id, qty: 1 },
          { itemId: chips.body.id, qty: 1 },
        ],
      })
      .expect(400);

    await walletSession(agent);
    const r = await agent.order({
      payMethod: 'WALLET',
      items: [{ menuItemId: combo.body.id, qty: 2 }],
    });
    expect(r.ok).toBe(true);
    expect(r.order!.total).toBe('3000000');
    expect(await stockOf(cola.body.id)).toBe(3);
    expect(await stockOf(chips.body.id)).toBe(0);
    // Chips tugadi → combo ham, chips ham menyuda yo'q
    const names = (await agent.catalog())?.menu[0]?.items.map((i) => i.name);
    expect(names).toEqual(['Choy', 'Cola']);
    const again = await agent.order({
      payMethod: 'WALLET',
      items: [{ menuItemId: combo.body.id, qty: 1 }],
    });
    expect(again.ok).toBe(false);
  });
});
