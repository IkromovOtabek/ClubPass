import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LedgerType, SessionStatus } from '@prisma/client';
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

const PER_MIN = 100n; // 6 000 tiyin / soat
const DEPOSIT = PER_MIN * 60n; // klub standarti — 60 daqiqa
/** 18:00 Toshkent — kelajakdagi bron */
const EVENING = '2026-12-02T18:00:00+05:00';

describe('Bron qilish (e2e)', () => {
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
    clock.set(NOON);
  });

  afterAll(async () => {
    await app?.close();
  });

  /** Klub: 1 zona, `pcCount` ta PC (birinchisida agent kaliti) */
  async function setup(pcCount = 1) {
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    await prisma.tariff.create({ data: { zoneId: zone.id, name: 'Kun', pricePerHour: 6_000n } });
    const agentKey = 'test-agent-' + randomUUID();
    const pcs = [];
    for (let n = 1; n <= pcCount; n++) {
      pcs.push(
        await prisma.pc.create({
          data: {
            clubId: club.id,
            zoneId: zone.id,
            number: n,
            ...(n === 1 && { agentKeyHash: hashAgentKey(agentKey) }),
          },
        }),
      );
    }
    const tok = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (tok.body.accessToken as string) };
    return { club, zone, pcs, agentKey, auth, base: '/clubs/' + club.id };
  }

  async function connectAgent(agentKey: string) {
    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    const qr = waitFor(agent, 'qr');
    await agent.connect();
    await qr;
    return agent;
  }

  async function customer(balance: bigint) {
    const tgId = randomInt(1, 2 ** 47);
    const auth = { Authorization: 'tma ' + buildInitData({ id: tgId, first_name: 'Mijoz' }) };
    const me = await http.get('/me').set(auth).expect(200);
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: me.body.id } });
    if (balance > 0n) {
      await wallets.credit({ walletId: wallet.id, amount: balance, type: LedgerType.TOPUP });
    }
    return { auth, userId: me.body.id as string, walletId: wallet.id };
  }

  const balanceOf = async (walletId: string) =>
    (await prisma.wallet.findUniqueOrThrow({ where: { id: walletId } })).balance;

  function book(auth: Record<string, string>, clubId: string, zoneId: string, startsAt = EVENING) {
    return http.post('/me/bookings').set(auth).send({ clubId, zoneId, startsAt, durationMin: 120 });
  }

  it("Mini App: katalog, bo'sh joy, depozit; bitta PC ikki marta band qilinmaydi", async () => {
    const { club, zone, pcs } = await setup(1);
    const a = await customer(DEPOSIT * 3n);
    const b = await customer(DEPOSIT * 3n);

    const catalog = await http.get('/me/bookings/clubs').set(a.auth).expect(200);
    const row = (catalog.body as { id: string }[]).find((c) => c.id === club.id);
    expect(row).toMatchObject({
      bookingDepositMinutes: 60,
      zones: [{ id: zone.id, pcCount: 1, pricePerHour: '6000' }],
    });

    const avail = await http
      .get('/me/bookings/availability')
      .query({ clubId: club.id, zoneId: zone.id, startsAt: EVENING, durationMin: 120 })
      .set(a.auth)
      .expect(200);
    expect(avail.body).toMatchObject({ available: true, freePcs: 1, deposit: String(DEPOSIT) });

    const created = await book(a.auth, club.id, zone.id).expect(201);
    expect(created.body).toMatchObject({
      status: 'BOOKED',
      deposit: String(DEPOSIT),
      pc: { number: 1 },
    });
    expect(await balanceOf(a.walletId)).toBe(DEPOSIT * 2n);

    // Kesishadigan vaqt — joy yo'q; kesishmaydigan — bor
    await book(b.auth, club.id, zone.id, '2026-12-02T19:00:00+05:00').expect(409);
    await book(b.auth, club.id, zone.id, '2026-12-02T20:00:00+05:00').expect(201);
    expect(pcs).toHaveLength(1);

    // Cheklovlar: o'tgan vaqt, 7 kundan uzoq, noto'g'ri davomiylik, balans
    await book(a.auth, club.id, zone.id, '2026-12-02T10:00:00+05:00').expect(400);
    await book(a.auth, club.id, zone.id, '2026-12-12T18:00:00+05:00').expect(400);
    await http
      .post('/me/bookings')
      .set(a.auth)
      .send({ clubId: club.id, zoneId: zone.id, startsAt: EVENING, durationMin: 45 })
      .expect(400);
    const poor = await customer(DEPOSIT - 1n);
    await book(poor.auth, club.id, zone.id, '2026-12-03T12:00:00+05:00').expect(402);

    // Ro'yxat
    const mine = await http.get('/me/bookings').set(a.auth).expect(200);
    expect(mine.body).toHaveLength(1);
  });

  it('ushlab turish: boshqa mijoz ocholmaydi, egasi ochsa depozit qaytadi', async () => {
    const { club, zone, agentKey } = await setup(1);
    const owner = await customer(DEPOSIT * 2n);
    const other = await customer(DEPOSIT * 2n);
    const booking = await book(owner.auth, club.id, zone.id).expect(201);
    expect(await balanceOf(owner.walletId)).toBe(DEPOSIT);

    clock.set('2026-12-02T17:50:00+05:00'); // 10 daqiqa oldin — ushlab turish oynasi
    const agent = await connectAgent(agentKey);

    const rotated = waitFor(agent, 'qr');
    const otherPreview = await http
      .get('/sessions/qr/' + agent.qr!.token)
      .set(other.auth)
      .expect(200);
    await rotated;
    expect(otherPreview.body).toMatchObject({ canStart: false });
    expect(otherPreview.body.reservedUntil).toBeTruthy();
    await http.post('/sessions/start').set(other.auth).send({ token: agent.qr!.token }).expect(409);

    const rotated2 = waitFor(agent, 'qr');
    const ownPreview = await http
      .get('/sessions/qr/' + agent.qr!.token)
      .set(owner.auth)
      .expect(200);
    await rotated2.catch(() => undefined);
    expect(ownPreview.body).toMatchObject({
      canStart: true,
      balance: String(DEPOSIT * 2n), // depozit qaytishini hisobga olib
      myBooking: { id: booking.body.id },
    });
    const unlocked = waitFor(agent, 'unlocked');
    const started = await http
      .post('/sessions/start')
      .set(owner.auth)
      .send({ token: agent.qr!.token })
      .expect(201);
    await unlocked;
    expect(started.body.balance).toBe(String(DEPOSIT * 2n - PER_MIN));
    const b = await prisma.booking.findUniqueOrThrow({ where: { id: booking.body.id } });
    expect(b).toMatchObject({ status: 'STARTED', sessionId: started.body.id });
    const refunds = await prisma.ledgerEntry.count({
      where: { refId: b.id, type: LedgerType.BOOKING_REFUND },
    });
    expect(refunds).toBe(1);
  });

  it('bekor qilish: oldindan — depozit qaytadi, kech — qaytmaydi; kelmasa NO_SHOW', async () => {
    const { club, zone, agentKey } = await setup(3);
    const c = await customer(DEPOSIT * 5n);

    const early = await book(c.auth, club.id, zone.id).expect(201);
    await http
      .post('/me/bookings/' + early.body.id + '/cancel')
      .set(c.auth)
      .expect(200);
    expect(await balanceOf(c.walletId)).toBe(DEPOSIT * 5n);
    await http
      .post('/me/bookings/' + early.body.id + '/cancel')
      .set(c.auth)
      .expect(409);

    const late = await book(c.auth, club.id, zone.id).expect(201);
    clock.set('2026-12-02T17:30:00+05:00'); // 30 daqiqa qoldi
    const cancelled = await http
      .post('/me/bookings/' + late.body.id + '/cancel')
      .set(c.auth)
      .expect(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    expect(await balanceOf(c.walletId)).toBe(DEPOSIT * 4n);

    // Begona foydalanuvchi bekor qila olmaydi
    const stranger = await customer(0n);
    const third = await book(c.auth, club.id, zone.id).expect(201);
    await http
      .post('/me/bookings/' + third.body.id + '/cancel')
      .set(stranger.auth)
      .expect(404);

    // 18:15 dan keyin kelmadi
    clock.set('2026-12-02T18:16:00+05:00');
    await connectAgent(agentKey);
    await billing.processDue();
    const ns = await prisma.booking.findUniqueOrThrow({ where: { id: third.body.id } });
    expect(ns.status).toBe('NO_SHOW');
    expect(await balanceOf(c.walletId)).toBe(DEPOSIT * 3n);
  });

  it("egasi oldin o'yinga kirgan bo'lsa yoki kompyuter o'chiq bo'lsa depozit qaytadi", async () => {
    const { club, zone, agentKey } = await setup(1);
    const c = await customer(DEPOSIT * 3n);
    const onTime = await book(c.auth, club.id, zone.id).expect(201);
    const offline = await book(c.auth, club.id, zone.id, '2026-12-02T20:00:00+05:00').expect(201);
    clock.set('2026-12-02T17:40:00+05:00');
    const agent = await connectAgent(agentKey);
    const started = await http
      .post('/sessions/start')
      .set(c.auth)
      .send({ token: agent.qr!.token })
      .expect(201);
    for (let i = 0; i < 20; i++) {
      clock.advance(60_000);
      await billing.processDue();
    }
    await http
      .post('/sessions/' + started.body.id + '/end')
      .set(c.auth)
      .expect(200);
    clock.set('2026-12-02T18:16:00+05:00');
    await billing.processDue();
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: onTime.body.id } })).toMatchObject(
      {
        status: 'STARTED',
        sessionId: started.body.id,
      },
    );

    agent.disconnect();
    await prisma.pc.update({ where: { id: started.body.pcId }, data: { status: 'OFFLINE' } });
    clock.set('2026-12-02T20:16:00+05:00');
    await billing.processDue();
    expect(
      await prisma.booking.findUniqueOrThrow({ where: { id: offline.body.id } }),
    ).toMatchObject({
      status: 'CANCELLED',
    });
    expect(await balanceOf(c.walletId)).toBe(DEPOSIT * 3n - 21n * PER_MIN);
  });

  it("admin: telefon broni depozitsiz, naqd faqat bron bo'yicha ochiladi", async () => {
    const { zone, pcs, agentKey, auth, base } = await setup(2);
    await http
      .post(base + '/bookings')
      .set(auth)
      .send({ startsAt: EVENING, durationMin: 60, customerName: 'Ali' })
      .expect(400);
    const created = await http
      .post(base + '/bookings')
      .set(auth)
      .send({
        pcId: pcs[0]!.id,
        startsAt: EVENING,
        durationMin: 60,
        customerName: 'Ali',
        customerPhone: '+998 90 111 22 33',
      })
      .expect(201);
    expect(created.body).toMatchObject({ deposit: '0', pc: { number: 1 } });
    // Shu PC band — avtomatik tanlovda ikkinchisi beriladi
    await http
      .post(base + '/bookings')
      .set(auth)
      .send({ pcId: pcs[0]!.id, startsAt: EVENING, durationMin: 60, customerName: 'Vali' })
      .expect(409);
    const second = await http
      .post(base + '/bookings')
      .set(auth)
      .send({ zoneId: zone.id, startsAt: EVENING, durationMin: 60, customerName: 'Vali' })
      .expect(201);
    expect(second.body.pc.number).toBe(2);

    const day = await http
      .get(base + '/bookings')
      .query({ date: '2026-12-02' })
      .set(auth)
      .expect(200);
    expect(day.body).toHaveLength(2);
    expect(day.body[0]).toMatchObject({ customerName: 'Ali', customerPhone: '+998901112233' });

    // Admin bekor qiladi
    await http
      .post(base + '/bookings/' + second.body.id + '/cancel')
      .set(auth)
      .send({ reason: "Qo'ng'iroq qildi" })
      .expect(200);

    clock.set('2026-12-02T17:55:00+05:00');
    const agent = await connectAgent(agentKey);
    await http
      .post(base + '/shifts')
      .set(auth)
      .send({ openingCash: '0' })
      .expect(201);
    await http
      .post(base + '/pcs/' + pcs[0]!.id + '/cash-session')
      .set(auth)
      .send({})
      .expect(409);
    const unlocked = waitFor(agent, 'unlocked');
    await http
      .post(base + '/pcs/' + pcs[0]!.id + '/cash-session')
      .set(auth)
      .send({ bookingId: created.body.id })
      .expect(201);
    await unlocked;
    const b = await prisma.booking.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(b.status).toBe('STARTED');

    // Boshqa klub xodimi ko'rmaydi
    const other = await setup(1);
    await http
      .post(other.base + '/bookings/' + created.body.id + '/cancel')
      .set(other.auth)
      .send({ reason: 'Begona' })
      .expect(404);
    await http
      .get(base + '/bookings')
      .set(other.auth)
      .expect(403);
  });
});
