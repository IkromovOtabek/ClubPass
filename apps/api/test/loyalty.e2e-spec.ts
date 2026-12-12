import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LedgerAccount, LedgerType, SessionStatus } from '@prisma/client';
import { randomInt, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { FakeAgent } from '../scripts/fake-agent.lib';
import { AppModule } from '../src/app.module';
import { BillingService } from '../src/billing/billing.service';
import { ClockService } from '../src/infra/infra.module';
import { LoyaltyService } from '../src/loyalty/loyalty.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { hashAgentKey } from '../src/realtime/agent-key';
import { setupApp } from '../src/setup-app';
import { WalletService } from '../src/wallet/wallet.service';
import { buildInitData, createClubWithStaff } from './factories';

const NOON = '2026-12-02T12:00:00+05:00';
class FakeClock extends ClockService {
  private t = new Date(NOON).getTime();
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

describe('Sodiqlik: bonus, keshbek, promo-kod, tug‘ilgan kun (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let billing: BillingService;
  let wallets: WalletService;
  let loyalty: LoyaltyService;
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
    loyalty = app.get(LoyaltyService);
    http = request(app.getHttpServer());
  });

  afterEach(async () => {
    for (const a of agents.splice(0)) a.disconnect();
    await prisma.session.updateMany({
      where: { status: SessionStatus.ACTIVE },
      data: { status: SessionStatus.FORCE_ENDED, endReason: 'TEST_CLEANUP' },
    });
    clock.set(NOON);
  });

  afterAll(async () => {
    await app?.close();
  });

  async function setup(clubData: { cashbackBps?: number; birthdayBonus?: bigint } = {}) {
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
    await prisma.club.update({ where: { id: club.id }, data: { walletFundingBalance: 1_000_000n, ...clubData } });
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    await prisma.tariff.create({ data: { zoneId: zone.id, name: 'Kun', pricePerHour: 6_000n } });
    const agentKey = 'test-agent-' + randomUUID();
    await prisma.pc.create({
      data: { clubId: club.id, zoneId: zone.id, number: 1, agentKeyHash: hashAgentKey(agentKey) },
    });
    const tok = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (tok.body.accessToken as string) };
    return { club, agentKey, auth, base: '/clubs/' + club.id };
  }

  async function connectAgent(agentKey: string) {
    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    const qr = waitFor(agent, 'qr');
    await agent.connect();
    await qr;
    return agent;
  }

  async function customer(main: bigint, bonus = 0n) {
    const tgId = randomInt(1, 2 ** 47);
    const auth = { Authorization: 'tma ' + buildInitData({ id: tgId, first_name: 'Mijoz' }) };
    const me = await http.get('/me').set(auth).expect(200);
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: me.body.id } });
    if (main > 0n) {
      await wallets.credit({ walletId: wallet.id, amount: main, type: LedgerType.TOPUP });
    }
    if (bonus > 0n) {
      await wallets.credit({
        walletId: wallet.id,
        amount: bonus,
        type: LedgerType.PROMO_BONUS,
        account: LedgerAccount.BONUS,
      });
    }
    return { auth, userId: me.body.id as string, walletId: wallet.id };
  }

  const walletOf = (id: string) => prisma.wallet.findUniqueOrThrow({ where: { id } });

  async function startSession(agent: FakeAgent, auth: Record<string, string>) {
    const unlocked = waitFor<{ balance: string }>(agent, 'unlocked');
    const res = await http
      .post('/sessions/start')
      .set(auth)
      .send({ token: agent.qr!.token })
      .expect(201);
    const payload = await unlocked;
    return { session: res.body as { id: string; balance: string }, payload };
  }

  it('avval bonus, keyin hamyon; agentga umumiy balans; keshbek faqat hamyondan sarflanganiga', async () => {
    const { club, agentKey, auth: admin, base } = await setup({ cashbackBps: 1000 }); // 10%
    const c = await customer(PER_MIN * 20n, PER_MIN * 2n);
    const agent = await connectAgent(agentKey);

    const preview = await http
      .get('/sessions/qr/' + agent.qr!.token)
      .set(c.auth)
      .expect(200);
    expect(preview.body).toMatchObject({
      balance: String(PER_MIN * 22n),
      bonusBalance: String(PER_MIN * 2n),
    });

    const { session, payload } = await startSession(agent, c.auth);
    expect(payload.balance).toBe(String(PER_MIN * 21n));
    expect(session.balance).toBe(String(PER_MIN * 21n));
    let w = await walletOf(c.walletId);
    expect(w).toMatchObject({ balance: PER_MIN * 20n, bonusBalance: PER_MIN });

    // 2-daqiqa — bonusning qolgani, 3-4 — hamyondan
    for (let i = 0; i < 3; i++) {
      clock.advance(MIN);
      expect((await billing.processDue()).charged).toBe(1);
    }
    w = await walletOf(c.walletId);
    expect(w).toMatchObject({ balance: PER_MIN * 18n, bonusBalance: 0n });
    const entries = await prisma.ledgerEntry.findMany({
      where: { refId: session.id, type: LedgerType.SESSION_CHARGE },
      orderBy: { createdAt: 'asc' },
    });
    expect(entries.map((e) => e.account)).toEqual(['BONUS', 'BONUS', 'MAIN', 'MAIN']);

    // Admin yopadi → keshbek 10% × (2 daqiqa hamyondan) = 20 tiyin bonusga
    await http
      .post(
        base +
          '/pcs/' +
          (await prisma.pc.findFirstOrThrow({ where: { clubId: club.id } })).id +
          '/session/end',
      )
      .set(admin)
      .expect(200);
    w = await walletOf(c.walletId);
    expect(w.bonusBalance).toBe((PER_MIN * 2n) / 10n);
    const cb = await prisma.ledgerEntry.findFirstOrThrow({
      where: { refId: session.id, type: LedgerType.CASHBACK },
    });
    expect(cb).toMatchObject({ account: 'BONUS', clubId: club.id });

    const me = await http.get('/me').set(c.auth).expect(200);
    expect(me.body).toMatchObject({ bonusBalance: '20', balance: String(PER_MIN * 18n) });
  });

  it('bar: bonusdan yechiladi, bekor qilinsa o‘sha hisoblarga qaytadi, yetkazilsa keshbek', async () => {
    const { club, agentKey, auth, base } = await setup({ cashbackBps: 500 }); // 5%
    const cat = await prisma.menuCategory.create({ data: { clubId: club.id, name: 'Ichimlik' } });
    const cola = await prisma.menuItem.create({
      data: { clubId: club.id, categoryId: cat.id, name: 'Cola', price: 1_000n },
    });
    const c = await customer(10_000n, 400n);
    const agent = await connectAgent(agentKey);
    await startSession(agent, c.auth); // 1-daqiqa 100 bonusdan
    let w = await walletOf(c.walletId);
    expect(w).toMatchObject({ balance: 10_000n, bonusBalance: 300n });

    const first = await agent.order({
      payMethod: 'WALLET',
      items: [{ menuItemId: cola.id, qty: 1 }],
    });
    expect(first.ok).toBe(true);
    w = await walletOf(c.walletId);
    expect(w).toMatchObject({ balance: 9_300n, bonusBalance: 0n });

    await http
      .post(base + '/orders/' + first.order!.id + '/action')
      .set(auth)
      .send({ action: 'cancel', reason: 'Mijoz rad etdi' })
      .expect(200);
    w = await walletOf(c.walletId);
    expect(w).toMatchObject({ balance: 10_000n, bonusBalance: 300n });

    const second = await agent.order({
      payMethod: 'WALLET',
      items: [{ menuItemId: cola.id, qty: 2 }],
    });
    await http
      .post(base + '/orders/' + second.order!.id + '/action')
      .set(auth)
      .send({ action: 'deliver' })
      .expect(200);
    w = await walletOf(c.walletId);
    // 2 000: 300 bonusdan, 1 700 hamyondan → keshbek 5% × 1 700 = 85
    expect(w).toMatchObject({ balance: 8_300n, bonusBalance: 85n });
  });

  it('promo-kod: yaratish, bir marta ishlatish, limit, muddat, rol', async () => {
    const { auth, base, club } = await setup();
    const code = 'WELCOME' + randomInt(1000, 9999);
    const created = await http
      .post(base + '/promo-codes')
      .set(auth)
      .send({ code: code.toLowerCase(), amount: '5000', maxUses: 1 })
      .expect(201);
    expect(created.body).toMatchObject({ code, amount: '5000', usedCount: 0 });
    await http
      .post(base + '/promo-codes')
      .set(auth)
      .send({ code, amount: '100' })
      .expect(409);
    await http
      .post(base + '/promo-codes')
      .set(auth)
      .send({ code: 'x', amount: '0' })
      .expect(400);

    const a = await customer(0n);
    const b = await customer(0n);
    const ok = await http
      .post('/me/promo')
      .set(a.auth)
      .send({ code: ' ' + code.toLowerCase() + ' ' })
      .expect(200);
    expect(ok.body).toMatchObject({ amount: '5000', bonusBalance: '5000' });
    await http.post('/me/promo').set(a.auth).send({ code }).expect(409);
    await http.post('/me/promo').set(b.auth).send({ code }).expect(409); // limit tugadi
    await http.post('/me/promo').set(b.auth).send({ code: 'YOQKOD123' }).expect(404);

    // Muddati o'tgan
    const old = 'OLD' + randomInt(1000, 9999);
    await http
      .post(base + '/promo-codes')
      .set(auth)
      .send({ code: old, amount: '100', validTo: '2026-12-01T00:00:00+05:00' })
      .expect(201);
    await http.post('/me/promo').set(b.auth).send({ code: old }).expect(404);

    // Kassir boshqara olmaydi; ishlatilgan kod o'chmaydi, nofaol bo'ladi
    const cashier = await createClubWithStaff(prisma, 'CASHIER');
    await prisma.staff.create({
      data: { clubId: club.id, userId: cashier.user.id, role: 'CASHIER' },
    });
    const ct = await http
      .post('/auth/admin/login')
      .send({ login: cashier.login, password: cashier.password })
      .expect(200);
    await http
      .get(base + '/promo-codes')
      .set({ Authorization: 'Bearer ' + (ct.body.accessToken as string) })
      .expect(403);
    await http
      .delete(base + '/promo-codes/' + created.body.id)
      .set(auth)
      .expect(204);
    const after = await prisma.promoCode.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(after).toMatchObject({ isActive: false, usedCount: 1 });
  });

  it("tug'ilgan kun: sana bir marta, faqat shu klubda o'ynaganlarga, yiliga bir marta", async () => {
    const { club, agentKey } = await setup({ birthdayBonus: 10_000n });
    const player = await customer(PER_MIN * 20n);
    const stranger = await customer(0n);
    await http.put('/me/birth-date').set(player.auth).send({ birthDate: '2000-12-02' }).expect(200);
    await http.put('/me/birth-date').set(player.auth).send({ birthDate: '2000-01-01' }).expect(409);
    await http
      .put('/me/birth-date')
      .set(stranger.auth)
      .send({ birthDate: '2000-12-02' })
      .expect(200);
    await http
      .put('/me/birth-date')
      .set(stranger.auth)
      .send({ birthDate: '2000-02-30' })
      .expect(400);

    // Faqat player shu klubda o'ynagan
    const agent = await connectAgent(agentKey);
    await startSession(agent, player.auth);

    expect(await loyalty.processBirthdays({ force: true })).toBeGreaterThanOrEqual(1);
    expect((await walletOf(player.walletId)).bonusBalance).toBe(10_000n);
    expect((await walletOf(stranger.walletId)).bonusBalance).toBe(0n);
    const entry = await prisma.ledgerEntry.findFirstOrThrow({
      where: { walletId: player.walletId, type: LedgerType.BIRTHDAY_BONUS },
    });
    expect(entry.clubId).toBe(club.id);

    // Takroriy tekshiruv — ikkinchi marta berilmaydi
    await loyalty.processBirthdays({ force: true });
    expect((await walletOf(player.walletId)).bonusBalance).toBe(10_000n);
    const me = await http.get('/me').set(player.auth).expect(200);
    expect(me.body.birthDate).toBe('2000-12-02');
  });
});
