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

describe('Faol sessiya amallari: pauza, vaqt qo‘shish, bepul daqiqa, jarima (e2e)', () => {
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

  async function setup(opts: { tariff?: boolean } = {}) {
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    if (opts.tariff !== false) {
      await prisma.tariff.create({ data: { zoneId: zone.id, name: 'Kun', pricePerHour: 6_000n } });
    }
    const agentKey = 'test-agent-' + randomUUID();
    const pc = await prisma.pc.create({
      data: { clubId: club.id, zoneId: zone.id, number: 7, agentKeyHash: hashAgentKey(agentKey) },
    });
    const owner = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (owner.body.accessToken as string) };
    const cashierLogin = 'kas-' + randomUUID().slice(0, 6);
    await http
      .post('/clubs/' + club.id + '/staff')
      .set(auth)
      .send({ login: cashierLogin, password: 'kassir-pass-1', firstName: 'K', role: 'CASHIER' })
      .expect(201);
    const c = await http
      .post('/auth/admin/login')
      .send({ login: cashierLogin, password: 'kassir-pass-1' })
      .expect(200);
    const cashier = { Authorization: 'Bearer ' + (c.body.accessToken as string) };
    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    const qr = waitFor(agent, 'qr');
    await agent.connect();
    await qr;
    const base = '/clubs/' + club.id;
    await http
      .post(base + '/shifts')
      .set(auth)
      .send({ openingCash: '0' })
      .expect(201);
    return { club, pc, auth, cashier, agent, base, agentKey, pcPath: base + '/pcs/' + pc.id };
  }

  async function nextMinute() {
    clock.advance(60_000);
    return billing.processDue();
  }

  it("oldindan olingan summa tarif o'zgarishi va kassa yaxlitlashidan qat'i nazar saqlanadi", async () => {
    const { club, pc, auth, cashier, pcPath, base } = await setup();
    await http.patch(base).set(auth).send({ cashRounding: '50000' }).expect(200);
    const received = PER_MIN * 3n + 50n;
    const started = await http
      .post(pcPath + '/cash-session')
      .set(cashier)
      .send({ prepaidAmount: received.toString() })
      .expect(201);
    await prisma.tariff.updateMany({
      where: { zoneId: pc.zoneId },
      data: { pricePerHour: 18_000n },
    });
    await nextMinute();
    await nextMinute();
    clock.advance(59_999);
    expect((await billing.processDue()).ended).toBe(0);
    clock.advance(1);
    expect((await billing.processDue()).ended).toBe(1);
    expect(
      await prisma.session.findUniqueOrThrow({ where: { id: started.body.id } }),
    ).toMatchObject({
      status: 'ENDED',
      chargedMinutes: 3,
      totalCharged: received,
    });
    const shift = await prisma.cashShift.findFirstOrThrow({ where: { clubId: club.id } });
    await http
      .post(base + '/shifts/' + shift.id + '/close')
      .set(cashier)
      .send({ countedCash: received.toString() })
      .expect(200);
  });

  it("klub bloklansa to'langan muddat tugashini kutmasdan pauzadagi sessiya yopiladi", async () => {
    const { club, cashier, pcPath } = await setup();
    const started = await http
      .post(pcPath + '/cash-session')
      .set(cashier)
      .send({ prepaidMinutes: 10 })
      .expect(201);
    await http
      .post(pcPath + '/session/pause')
      .set(cashier)
      .expect(200);
    await prisma.club.update({ where: { id: club.id }, data: { status: 'SUSPENDED' } });
    expect((await billing.processDue()).ended).toBe(1);
    expect(
      await prisma.session.findUniqueOrThrow({ where: { id: started.body.id } }),
    ).toMatchObject({
      status: 'ENDED',
      endReason: 'CLUB_BLOCKED',
      totalCharged: PER_MIN,
    });
  });

  it("pauza: billing to'xtaydi, PC qulflanadi, davom ettirilganda qolgan vaqt saqlanadi", async () => {
    const { pc, cashier, agent, pcPath, agentKey } = await setup();
    const unlocked = waitFor(agent, 'unlocked');
    await http
      .post(pcPath + '/cash-session')
      .set(cashier)
      .send({ prepaidMinutes: 10 })
      .expect(201);
    await unlocked;
    await nextMinute(); // 2-daqiqa
    const before = await prisma.session.findFirstOrThrow({ where: { pcId: pc.id } });
    expect(before.chargedMinutes).toBe(2);

    const lock = waitFor(agent, 'pc.lock');
    const paused = await http
      .post(pcPath + '/session/pause')
      .set(cashier)
      .expect(200);
    expect(paused.body.pausedAt).toBeTruthy();
    // Agent "admin yopdi" emas, pauza ekranini ko'rsatishi uchun
    expect(await lock).toEqual({ maintenance: false, paused: true });
    await http
      .post(pcPath + '/session/pause')
      .set(cashier)
      .expect(409);

    // 30 daqiqa pauza — hech narsa yechilmaydi, sessiya yopilmaydi
    for (let i = 0; i < 30; i++) await nextMinute();
    const during = await prisma.session.findUniqueOrThrow({ where: { id: before.id } });
    expect(during).toMatchObject({ status: 'ACTIVE', chargedMinutes: 2 });
    expect(during.totalCharged).toBe(PER_MIN * 2n);

    // Pauzada qayta ulangan agent ochilmaydi — qulf qoladi
    agent.disconnect();
    const again = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(again);
    const relock = waitFor(again, 'pc.lock');
    await again.connect();
    await relock;

    const resumed = waitFor<SessionStartPayload>(again, 'unlocked');
    const r = await http
      .post(pcPath + '/session/resume')
      .set(cashier)
      .expect(200);
    const payload = await resumed;
    // Pauzagacha qolgan to'langan vaqt (paidUntil - pausedAt) saqlanadi
    const remaining = before.paidUntil.getTime() - new Date(paused.body.pausedAt).getTime();
    expect(new Date(r.body.paidUntil).getTime()).toBe(clock.now().getTime() + remaining);
    expect(r.body.pausedMs).toBe(30 * 60_000);
    // Agentga "samarali boshlanish": pauza o'ynalgan vaqtga kirmaydi
    expect(new Date(payload.startedAt).getTime()).toBe(before.startedAt.getTime() + 30 * 60_000);
    await http
      .post(pcPath + '/session/resume')
      .set(cashier)
      .expect(409);

    await nextMinute();
    const after = await prisma.session.findUniqueOrThrow({ where: { id: before.id } });
    expect(after.chargedMinutes).toBe(3);
  });

  it("vaqt qo'shish: naqd vaqtli sessiyada daqiqa yoki summa; hamyon va vaqtsiz sessiyada rad", async () => {
    const { pc, cashier, agent, pcPath } = await setup();
    const unlocked = waitFor(agent, 'unlocked');
    await http
      .post(pcPath + '/cash-session')
      .set(cashier)
      .send({ prepaidMinutes: 2 })
      .expect(201);
    await unlocked;

    const resync = waitFor<SessionStartPayload>(agent, 'unlocked');
    await http
      .post(pcPath + '/session/add-time')
      .set(cashier)
      .send({ minutes: 3 })
      .expect(200);
    expect((await resync).prepaidMinutes).toBe(5);
    const byAmount = await http
      .post(pcPath + '/session/add-time')
      .set(cashier)
      .send({ amount: String(PER_MIN * 4n + 50n) })
      .expect(200);
    expect(byAmount.body).toMatchObject({
      prepaidMinutes: 9,
      prepaidAmount: String(PER_MIN * 4n + 50n),
    });
    await http
      .post(pcPath + '/session/add-time')
      .set(cashier)
      .send({ amount: '50' })
      .expect(400);
    await http
      .post(pcPath + '/session/add-time')
      .set(cashier)
      .send({ minutes: 1, amount: '100' })
      .expect(400);

    // 9 daqiqa o'tadi, keyin PREPAID_OVER
    for (let i = 0; i < 9; i++) await nextMinute();
    const s = await prisma.session.findFirstOrThrow({ where: { pcId: pc.id } });
    expect(s).toMatchObject({
      status: 'ENDED',
      endReason: 'PREPAID_OVER',
      chargedMinutes: 9,
      totalCharged: PER_MIN * 9n + 50n,
    });

    // Vaqtsiz naqd sessiya
    const u2 = waitFor(agent, 'unlocked');
    await http
      .post(pcPath + '/cash-session')
      .set(cashier)
      .send({})
      .expect(201);
    await u2;
    await http
      .post(pcPath + '/session/add-time')
      .set(cashier)
      .send({ minutes: 5 })
      .expect(409);
  });

  it("bepul daqiqalar: faqat egasi/admin, sabab bilan; o'sha daqiqalar uchun pul yechilmaydi", async () => {
    const { pc, auth, cashier, agent, pcPath, club } = await setup();
    // Hamyon sessiyasi
    const tgId = randomInt(1, 2 ** 47);
    const tma = { Authorization: 'tma ' + buildInitData({ id: tgId, first_name: 'M' }) };
    const me = await http.get('/me').set(tma).expect(200);
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: me.body.id } });
    await wallets.credit({ walletId: wallet.id, amount: 10_000n, type: LedgerType.TOPUP });
    await http
      .get('/sessions/qr/' + agent.qr!.token)
      .set(tma)
      .expect(200);
    const unlocked = waitFor(agent, 'unlocked');
    await http.post('/sessions/start').set(tma).send({ token: agent.qr!.token }).expect(201);
    await unlocked;
    const balanceAfterStart = (await prisma.wallet.findUniqueOrThrow({ where: { id: wallet.id } }))
      .balance;

    await http
      .post(pcPath + '/session/free-time')
      .set(cashier)
      .send({ minutes: 2, reason: 'Kompyuter qotib qoldi' })
      .expect(403);
    await http
      .post(pcPath + '/session/free-time')
      .set(auth)
      .send({ minutes: 2 })
      .expect(400);
    const free = await http
      .post(pcPath + '/session/free-time')
      .set(auth)
      .send({ minutes: 2, reason: 'Kompyuter qotib qoldi' })
      .expect(200);
    expect(free.body).toMatchObject({ freeMinutes: 2, freeMinutesLeft: 2 });

    await nextMinute();
    await nextMinute();
    let w = await prisma.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
    expect(w.balance).toBe(balanceAfterStart);
    await nextMinute();
    w = await prisma.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
    expect(w.balance).toBe(balanceAfterStart - PER_MIN);
    const s = await prisma.session.findFirstOrThrow({ where: { pcId: pc.id, status: 'ACTIVE' } });
    expect(s).toMatchObject({ chargedMinutes: 4, freeMinutesLeft: 0, pricePerMinute: PER_MIN });
    expect(s.totalCharged).toBe(PER_MIN * 2n);

    const entry = await prisma.auditLog.findFirstOrThrow({
      where: { clubId: club.id, action: 'pcs.freeTime' },
    });
    expect(entry).toMatchObject({ suspicious: true, reason: 'Kompyuter qotib qoldi' });
  });

  it("bepul sessiya: tarifsiz zonada ochiladi, har daqiqa 0 so'm, faqat MANAGERS va sabab bilan", async () => {
    const { club, pc, auth, cashier, agent, base, pcPath } = await setup({ tariff: false });
    // Tarifsiz zonada naqd sessiya ochilmaydi
    await http
      .post(pcPath + '/cash-session')
      .set(cashier)
      .send({})
      .expect(409);
    await http
      .post(pcPath + '/free-session')
      .set(cashier)
      .send({ reason: "Turnir g'olibi" })
      .expect(403);
    await http
      .post(pcPath + '/free-session')
      .set(auth)
      .send({})
      .expect(400);

    const unlocked = waitFor<SessionStartPayload>(agent, 'unlocked');
    const opened = await http
      .post(pcPath + '/free-session')
      .set(auth)
      .send({ reason: "Turnir g'olibi" })
      .expect(201);
    expect(opened.body).toMatchObject({
      isFree: true,
      payMode: 'CASH',
      tariffId: null,
      prepaidMinutes: null,
      totalCharged: '0',
      pricePerMinute: '0',
    });
    await unlocked;

    for (let i = 0; i < 3; i++) await nextMinute();
    const s = await prisma.session.findUniqueOrThrow({ where: { id: opened.body.id as string } });
    expect(s).toMatchObject({ status: 'ACTIVE', chargedMinutes: 4, freeMinutesLeft: 0 });
    expect(s.totalCharged).toBe(0n);

    const entry = await prisma.auditLog.findFirstOrThrow({
      where: { clubId: club.id, action: 'pcs.openFreeSession' },
    });
    expect(entry).toMatchObject({ suspicious: true, reason: "Turnir g'olibi" });

    // Ochiq bepul sessiya bilan smena yopilmaydi; yopilgach kassaga 0 so'm
    const shift = await http
      .get(base + '/shifts/current')
      .set(auth)
      .expect(200);
    await http
      .post(base + '/shifts/' + shift.body.id + '/close')
      .set(auth)
      .send({ countedCash: '0' })
      .expect(409);
    const ended = await http
      .post(pcPath + '/session/end')
      .set(auth)
      .expect(200);
    expect(ended.body.totalCharged).toBe('0');
    await http
      .post(base + '/shifts/' + shift.body.id + '/close')
      .set(auth)
      .send({ countedCash: '0' })
      .expect(200);
    expect((await prisma.pc.findUniqueOrThrow({ where: { id: pc.id } })).status).toBe('IDLE');
  });

  it("jarima: faqat egasi/admin, sabab majburiy, naqd sessiya summasiga qo'shiladi, yopilgan sessiyaga yo'q", async () => {
    const { pc, auth, cashier, agent, pcPath } = await setup();
    const unlocked = waitFor(agent, 'unlocked');
    await http
      .post(pcPath + '/cash-session')
      .set(cashier)
      .send({})
      .expect(201);
    await unlocked;
    // Kassir jarima qo'ya olmaydi (MANAGERS)
    await http
      .post(pcPath + '/session/penalty')
      .set(cashier)
      .send({ amount: '500000', reason: 'Quloqchin sindi' })
      .expect(403);
    await http
      .post(pcPath + '/session/penalty')
      .set(auth)
      .send({ amount: '500000' })
      .expect(400);
    const p = await http
      .post(pcPath + '/session/penalty')
      .set(auth)
      .send({ amount: '500000', reason: 'Quloqchin sindi' })
      .expect(200);
    expect(p.body).toMatchObject({
      penaltyTotal: '500000',
      totalCharged: String(500_000n + PER_MIN),
    });
    const ended = await http
      .post(pcPath + '/session/end')
      .set(cashier)
      .expect(200);
    expect(ended.body.totalCharged).toBe(String(500_000n + PER_MIN));
    await http
      .post(pcPath + '/session/penalty')
      .set(auth)
      .send({ amount: '1', reason: 'Sessiya yoq' })
      .expect(409);
    void pc;
  });

  it('narx qoidalari: naqd summa yaxlitlanadi, doimiy mijozga chegirma, tarif hafta kunlari', async () => {
    const { club, auth, cashier, agent, pcPath, base } = await setup();
    await http.patch(base).set(cashier).send({ cashRounding: '50000' }).expect(403);
    await http.patch(base).set(auth).send({ cashRounding: '12345' }).expect(400);
    await http
      .patch(base)
      .set(auth)
      .send({ cashRounding: '50000', discountTiers: [{ hours: 1, pct: 10 }] })
      .expect(200);

    // Naqd: 1 daqiqa (100 tiyin) → 500 so'mga yaxlitlanadi
    const u1 = waitFor(agent, 'unlocked');
    await http
      .post(pcPath + '/cash-session')
      .set(cashier)
      .send({})
      .expect(201);
    await u1;
    const nextQr = waitFor(agent, 'qr');
    const ended = await http
      .post(pcPath + '/session/end')
      .set(cashier)
      .expect(200);
    expect(ended.body.totalCharged).toBe('50000');
    await nextQr;

    // Hamyon: shu klubda 60 daqiqa o'ynagan mijoz — 10% chegirma
    const tgId = randomInt(1, 2 ** 47);
    const tma = { Authorization: 'tma ' + buildInitData({ id: tgId, first_name: 'D' }) };
    const me = await http.get('/me').set(tma).expect(200);
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: me.body.id } });
    await wallets.credit({ walletId: wallet.id, amount: 10_000n, type: LedgerType.TOPUP });
    const pc = await prisma.pc.findFirstOrThrow({ where: { clubId: club.id } });
    await prisma.session.create({
      data: {
        pcId: pc.id,
        userId: me.body.id,
        clubId: club.id,
        tariffId: (await prisma.tariff.findFirstOrThrow({ where: { zoneId: pc.zoneId } })).id,
        pricePerMinute: PER_MIN,
        chargedMinutes: 60,
        totalCharged: PER_MIN * 60n,
        paidUntil: clock.now(),
        status: 'ENDED',
        endedAt: clock.now(),
      },
    });
    const qr = agent.qr!.token;
    const preview = await http
      .get('/sessions/qr/' + qr)
      .set(tma)
      .expect(200);
    expect(preview.body.tariff).toMatchObject({ pricePerMinute: '90', discountPct: 10 });
    const u2 = waitFor(agent, 'unlocked');
    await http.post('/sessions/start').set(tma).send({ token: agent.qr!.token }).expect(201);
    await u2;
    await nextMinute();
    const s = await prisma.session.findFirstOrThrow({
      where: { userId: me.body.id, status: 'ACTIVE' },
    });
    expect(s).toMatchObject({ discountPct: 10, pricePerMinute: 90n, totalCharged: 180n });

    // Tarif hafta kunlari: noto'g'ri maska rad etiladi, to'g'risi saqlanadi
    const zone = await prisma.zone.findFirstOrThrow({ where: { clubId: club.id } });
    await http
      .post(base + '/tariffs')
      .set(auth)
      .send({ zoneId: zone.id, name: 'Dam olish', pricePerHour: '900000', weekdays: 0 })
      .expect(400);
    const weekend = await http
      .post(base + '/tariffs')
      .set(auth)
      .send({ zoneId: zone.id, name: 'Dam olish', pricePerHour: '900000', weekdays: 96 })
      .expect(201);
    expect(weekend.body.weekdays).toBe(96);
  });
});
