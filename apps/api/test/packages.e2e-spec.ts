import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LedgerType, SessionStatus } from '@prisma/client';
import type { SessionStartPayload } from '@clubpass/shared';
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

/** Toshkent vaqti bilan boshqariladigan soat */
class FakeClock extends ClockService {
  private t = new Date('2026-12-02T12:00:00+05:00').getTime();
  override now(): Date {
    return new Date(this.t);
  }
  advance(ms: number): void {
    this.t += ms;
  }
  set(iso: string): void {
    this.t = new Date(iso).getTime();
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

const MIN = 60_000;
const PER_MIN = 100n; // 6 000 tiyin / soat
const PKG_PRICE = 15_000n; // 3 soat (180 daqiqa = 18 000 o'rniga)

describe('Paketlar (e2e)', () => {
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
    clock.set('2026-12-02T12:00:00+05:00');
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
      data: { clubId: club.id, zoneId: zone.id, number: 1, agentKeyHash: hashAgentKey(agentKey) },
    });
    const tok = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (tok.body.accessToken as string) };
    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    const qr = waitFor(agent, 'qr');
    await agent.connect();
    await qr;
    return { club, zone, pc, auth, agent, base: '/clubs/' + club.id };
  }

  async function customer(balance: bigint) {
    const tgId = randomInt(1, 2 ** 47);
    const auth = { Authorization: 'tma ' + buildInitData({ id: tgId, first_name: 'Mijoz' }) };
    const me = await http.get('/me').set(auth).expect(200);
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: me.body.id } });
    if (balance > 0n) {
      await wallets.credit({ walletId: wallet.id, amount: balance, type: LedgerType.TOPUP });
    }
    return { auth, walletId: wallet.id };
  }

  async function createPackages(base: string, auth: Record<string, string>, zoneId: string) {
    const three = await http
      .post(base + '/packages')
      .set(auth)
      .send({ zoneId, name: '3 soat', price: String(PKG_PRICE), durationMin: 180 })
      .expect(201);
    const night = await http
      .post(base + '/packages')
      .set(auth)
      .send({
        zoneId,
        name: 'Tungi',
        price: '40000',
        endsAtMin: 8 * 60,
        availableFromMin: 22 * 60,
        availableToMin: 2 * 60,
      })
      .expect(201);
    return { three: three.body as { id: string }, night: night.body as { id: string } };
  }

  it("CRUD: validatsiya, rol, ishlatilgan paket o'chirilmaydi", async () => {
    const { zone, auth, base } = await setup();
    await http
      .post(base + '/packages')
      .set(auth)
      .send({ zoneId: zone.id, name: 'X', price: '1000', durationMin: 60, endsAtMin: 480 })
      .expect(400);
    await http
      .post(base + '/packages')
      .set(auth)
      .send({ zoneId: zone.id, name: 'X', price: '1000' })
      .expect(400);
    await http
      .post(base + '/packages')
      .set(auth)
      .send({ zoneId: randomUUID(), name: 'X', price: '1000', durationMin: 60 })
      .expect(404);
    const { three } = await createPackages(base, auth, zone.id);
    const list = await http
      .get(base + '/packages')
      .set(auth)
      .expect(200);
    expect(list.body).toHaveLength(2);
    expect(list.body[0]).toMatchObject({ name: '3 soat', price: String(PKG_PRICE) });

    // Turini almashtirish: endsAtMin berilsa durationMin tozalanadi
    const patched = await http
      .patch(base + '/packages/' + three.id)
      .set(auth)
      .send({ endsAtMin: 600 })
      .expect(200);
    expect(patched.body).toMatchObject({ durationMin: null, endsAtMin: 600 });

    // Kassir ko'radi, lekin o'zgartira olmaydi; begona klub paketi — 404
    const other = await setup('CASHIER');
    await http
      .get(other.base + '/packages')
      .set(other.auth)
      .expect(200);
    await http
      .post(other.base + '/packages')
      .set(other.auth)
      .send({ zoneId: other.zone.id, name: 'X', price: '1000', durationMin: 60 })
      .expect(403);
    await http
      .delete(base + '/packages/' + three.id)
      .set(other.auth)
      .expect(403);
    await http
      .delete(base + '/packages/' + three.id)
      .set(auth)
      .expect(204);
    expect(await prisma.package.findUnique({ where: { id: three.id } })).toBeNull();
  });

  it('hamyon: paket narxi bir martada, tugagach daqiqalik davom etadi', async () => {
    const { zone, auth, base, agent } = await setup();
    const { three, night } = await createPackages(base, auth, zone.id);
    const c = await customer(PKG_PRICE + PER_MIN * 2n);

    const rotated = waitFor(agent, 'qr');
    const preview = await http
      .get('/sessions/qr/' + agent.qr!.token)
      .set(c.auth)
      .expect(200);
    await rotated;
    // Kunduzi tungi paket ko'rinmaydi
    expect(preview.body.packages).toEqual([
      { id: three.id, name: '3 soat', price: String(PKG_PRICE), minutes: 180, affordable: true },
    ]);
    await http
      .post('/sessions/start')
      .set(c.auth)
      .send({ token: agent.qr!.token, packageId: night.id })
      .expect(409);

    const unlocked = waitFor<SessionStartPayload>(agent, 'unlocked');
    const started = await http
      .post('/sessions/start')
      .set(c.auth)
      .send({ token: agent.qr!.token, packageId: three.id })
      .expect(201);
    const payload = await unlocked;
    expect(payload.packageName).toBe('3 soat');
    expect(started.body).toMatchObject({
      balance: String(PER_MIN * 2n),
      totalCharged: String(PKG_PRICE),
      chargedMinutes: 180,
      packageName: '3 soat',
    });
    expect(new Date(started.body.paidUntil as string).getTime() - clock.now().getTime()).toBe(
      180 * MIN,
    );
    const ledger = await prisma.ledgerEntry.findMany({ where: { refId: started.body.id } });
    expect(ledger.map((l) => l.amount)).toEqual([-PKG_PRICE]);

    // Paket davomida yechim yo'q
    clock.advance(90 * MIN);
    expect((await billing.processDue()).charged).toBe(0);

    // Paket tugadi — keyingi daqiqalar oddiy tarifda, balans tugagach NO_BALANCE
    // Navbatdagi daqiqa paidUntil'dan CHARGE_LEAD_MS (15 s) oldin yechiladi — undan oldin emas
    clock.advance(90 * MIN - 16_000);
    expect((await billing.processDue()).charged).toBe(0);
    expect(await prisma.ledgerEntry.count({ where: { refId: started.body.id } })).toBe(1);
    clock.advance(2_000);
    const tick = waitFor(agent, 'tick');
    expect((await billing.processDue()).charged).toBe(1);
    await tick;
    clock.advance(MIN);
    expect((await billing.processDue()).charged).toBe(1);
    clock.advance(MIN);
    await billing.processDue();
    const s = await prisma.session.findUniqueOrThrow({ where: { id: started.body.id } });
    expect(s).toMatchObject({
      status: 'ENDED',
      endReason: 'NO_BALANCE',
      totalCharged: PKG_PRICE + PER_MIN * 2n,
    });
  });

  it("hamyonda paketga yetmasa — 402; tungi paket kechasi ko'rinadi", async () => {
    const { zone, auth, base, agent } = await setup();
    const { three, night } = await createPackages(base, auth, zone.id);
    const c = await customer(PKG_PRICE - 1n);
    await http
      .get('/sessions/qr/' + agent.qr!.token)
      .set(c.auth)
      .expect(200);
    await http
      .post('/sessions/start')
      .set(c.auth)
      .send({ token: agent.qr!.token, packageId: three.id })
      .expect(402);

    clock.set('2026-12-02T23:00:00+05:00');
    const rotated = waitFor(agent, 'qr');
    await http
      .get('/sessions/qr/' + agent.qr!.token)
      .set(c.auth)
      .expect(200);
    await rotated.catch(() => undefined);
    const preview = await http
      .get('/sessions/qr/' + agent.qr!.token)
      .set(c.auth)
      .expect(200);
    const n = (
      preview.body.packages as { id: string; minutes: number; affordable: boolean }[]
    ).find((p) => p.id === night.id);
    expect(n).toMatchObject({ minutes: 540, affordable: false });
  });

  it('naqd: paket narxi smenaga, tugagach PREPAID_OVER', async () => {
    const { zone, auth, base, pc, agent } = await setup();
    const { three } = await createPackages(base, auth, zone.id);
    await http
      .post(base + '/shifts')
      .set(auth)
      .send({ openingCash: '0' })
      .expect(201);
    await http
      .post(base + '/pcs/' + pc.id + '/cash-session')
      .set(auth)
      .send({ packageId: three.id, prepaidMinutes: 10 })
      .expect(400);

    const unlocked = waitFor<SessionStartPayload>(agent, 'unlocked');
    const s = await http
      .post(base + '/pcs/' + pc.id + '/cash-session')
      .set(auth)
      .send({ packageId: three.id })
      .expect(201);
    expect((await unlocked).packageName).toBe('3 soat');
    expect(s.body).toMatchObject({
      payMode: 'CASH',
      prepaidMinutes: 180,
      prepaidAmount: String(PKG_PRICE),
      totalCharged: String(PKG_PRICE),
    });

    clock.advance(180 * MIN);
    await billing.processDue();
    const ended = await prisma.session.findUniqueOrThrow({ where: { id: s.body.id } });
    expect(ended).toMatchObject({
      status: 'ENDED',
      endReason: 'PREPAID_OVER',
      totalCharged: PKG_PRICE,
    });
    const shift = await http
      .get(base + '/shifts/current')
      .set(auth)
      .expect(200);
    expect(shift.body).toMatchObject({ cashSessions: String(PKG_PRICE) });
  });
});
