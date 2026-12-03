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

describe('Klub yangiliklari (e2e)', () => {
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
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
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
    return { club, auth, agent, base: '/clubs/' + club.id };
  }

  it("CRUD, agent qulf ekrani, Mini App — faqat o'ynagan klublar; muddati o'tgani ko'rinmaydi", async () => {
    const { club, auth, agent, base } = await setup();
    await http
      .post(base + '/news')
      .set(auth)
      .send({ title: '', body: 'x' })
      .expect(400);
    await http
      .post(base + '/news')
      .set(auth)
      .send({ title: 'X', body: 'y', imageUrl: 'http://rasm.uz/a.jpg' })
      .expect(400);

    const updated = waitFor(agent, 'catalog.updated');
    const first = await http
      .post(base + '/news')
      .set(auth)
      .send({ title: 'Turnir shanba kuni', body: 'CS2 5x5, sovrin 1 mln' })
      .expect(201);
    await updated;
    await http
      .post(base + '/news')
      .set(auth)
      .send({ title: 'Yangi VIP zona', body: 'RTX 4080', pinned: true })
      .expect(201);
    await http
      .post(base + '/news')
      .set(auth)
      .send({ title: 'Eski aksiya', body: 'tugagan', expiresAt: '2020-01-01T00:00:00Z' })
      .expect(201);

    const catalog = await agent.catalog();
    expect(catalog?.news?.map((n) => n.title)).toEqual(['Yangi VIP zona', 'Turnir shanba kuni']);

    // Mini App: hali o'ynamagan — bo'sh; o'ynagach — klub yangiliklari
    const tma = {
      Authorization: 'tma ' + buildInitData({ id: randomInt(1, 2 ** 47), first_name: 'M' }),
    };
    const me = await http.get('/me').set(tma).expect(200);
    expect((await http.get('/me/news').set(tma).expect(200)).body).toEqual([]);
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: me.body.id } });
    await wallets.credit({ walletId: wallet.id, amount: 100_000n, type: LedgerType.TOPUP });
    await http
      .get('/sessions/qr/' + agent.qr!.token)
      .set(tma)
      .expect(200);
    await http.post('/sessions/start').set(tma).send({ token: agent.qr!.token }).expect(201);
    const feed = await http.get('/me/news').set(tma).expect(200);
    expect(feed.body).toHaveLength(2);
    expect(feed.body[0]).toMatchObject({
      title: 'Yangi VIP zona',
      pinned: true,
      clubName: club.name,
    });

    // Tahrirlash va o'chirish; kassir yoza olmaydi; begona klub yangiligi — 404
    await http
      .patch(base + '/news/' + first.body.id)
      .set(auth)
      .send({ pinned: true })
      .expect(200);
    const cashier = await createClubWithStaff(prisma, 'CASHIER');
    await prisma.staff.create({
      data: { clubId: club.id, userId: cashier.user.id, role: 'CASHIER' },
    });
    const ct = await http
      .post('/auth/admin/login')
      .send({ login: cashier.login, password: cashier.password })
      .expect(200);
    const cAuth = { Authorization: 'Bearer ' + (ct.body.accessToken as string) };
    await http
      .get(base + '/news')
      .set(cAuth)
      .expect(200);
    await http
      .post(base + '/news')
      .set(cAuth)
      .send({ title: 'X', body: 'y' })
      .expect(403);
    const other = await setup();
    await http
      .delete(other.base + '/news/' + first.body.id)
      .set(other.auth)
      .expect(404);
    await http
      .delete(base + '/news/' + first.body.id)
      .set(auth)
      .expect(204);
    expect(
      (
        await http
          .get(base + '/news')
          .set(auth)
          .expect(200)
      ).body,
    ).toHaveLength(2);
  });
});
