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

/** Bugungi sana klub vaqt mintaqasida (YYYY-MM-DD) */
function today(clock: FakeClock, tz = 'Asia/Tashkent'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(clock.now());
}

const PER_MIN = 100n; // 6000 tiyin / soat

describe('Admin: kassir, sessiyalar ro‘yxati va hisobotlar (e2e)', () => {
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

  async function login(role: 'OWNER' | 'CASHIER') {
    const { club, login: l, password } = await createClubWithStaff(prisma, role);
    const res = await http.post('/auth/admin/login').send({ login: l, password }).expect(200);
    return {
      club,
      auth: { Authorization: 'Bearer ' + (res.body.accessToken as string) },
      base: '/clubs/' + club.id,
    };
  }

  async function withPc(role: 'OWNER' | 'CASHIER' = 'OWNER') {
    const ctx = await login(role);
    const zone = await prisma.zone.create({ data: { clubId: ctx.club.id, name: 'Standart' } });
    await prisma.tariff.create({ data: { zoneId: zone.id, name: 'Kun', pricePerHour: 6_000n } });
    const agentKey = 'test-agent-' + randomUUID();
    const pc = await prisma.pc.create({
      data: {
        clubId: ctx.club.id,
        zoneId: zone.id,
        number: 7,
        agentKeyHash: hashAgentKey(agentKey),
      },
    });
    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    const qr = waitFor(agent, 'qr');
    await agent.connect();
    await qr;
    return { ...ctx, pc, agent };
  }

  /** Telegram orqali kelgan mijoz (hamyon bilan), ixtiyoriy telefon */
  async function customer(phone?: string, firstName = 'Mijoz') {
    const tgId = randomInt(1, 2 ** 47);
    const tma = { Authorization: 'tma ' + buildInitData({ id: tgId, first_name: firstName }) };
    const me = await http.get('/me').set(tma).expect(200);
    if (phone) await prisma.user.update({ where: { id: me.body.id }, data: { phone } });
    return { userId: me.body.id as string, tgId, tma };
  }

  describe('kassir', () => {
    it('mijozni telefon, Telegram ID va ism bo‘yicha topadi', async () => {
      const { auth, base, club } = await login('CASHIER');
      const suffix = String(randomInt(1_000_000, 9_999_999));
      const c = await customer('+99890' + suffix, 'Qidiruvbek' + suffix);
      const trial = await login('OWNER');
      await prisma.club.update({
        where: { id: trial.club.id },
        data: { status: 'TRIAL', trialEndsAt: new Date(Date.now() + 86_400_000) },
      });
      const trialSearch = await http
        .get(trial.base + '/customers')
        .query({ q: suffix })
        .set(trial.auth)
        .expect(403);
      expect(trialSearch.body.code).toBe('CLUB_WALLET_DISABLED');
      expect(
        (
          await http
            .get(base + '/customers')
            .query({ q: suffix })
            .set(auth)
            .expect(200)
        ).body,
      ).toEqual([]);
      await http
        .put('/me/wallet/clubs/' + club.id)
        .set(c.tma)
        .expect(204);

      const byPhone = await http
        .get(base + '/customers')
        .query({ q: suffix })
        .set(auth)
        .expect(200);
      expect(byPhone.body).toEqual([
        expect.objectContaining({ id: c.userId, phone: '+99890' + suffix, balance: '0' }),
      ]);
      const byTg = await http
        .get(base + '/customers')
        .query({ q: String(c.tgId) })
        .set(auth)
        .expect(200);
      expect(byTg.body.map((u: { id: string }) => u.id)).toContain(c.userId);
      const byName = await http
        .get(base + '/customers')
        .query({ q: 'qidiruvbek' + suffix })
        .set(auth)
        .expect(200);
      expect(byName.body).toHaveLength(1);

      // Juda qisqa so'rov va 3 raqamdan kam telefon bo'lagi
      await http
        .get(base + '/customers')
        .query({ q: 'a' })
        .set(auth)
        .expect(400);
      expect(
        (
          await http
            .get(base + '/customers')
            .query({ q: '12' })
            .set(auth)
            .expect(200)
        ).body,
      ).toEqual([]);
      await http
        .get(base + '/customers')
        .query({ q: suffix })
        .expect(401);
      await http
        .delete('/me/wallet/clubs/' + club.id)
        .set(c.tma)
        .expect(204);
      expect(
        (
          await http
            .get(base + '/customers')
            .query({ q: suffix })
            .set(auth)
            .expect(200)
        ).body,
      ).toEqual([]);
    });

    it('rozilik QR havolasi: Mini App klub ruxsati oynasiga olib boradi', async () => {
      const { auth, base, club } = await login('CASHIER');
      const res = await http
        .get(base + '/customers/consent-link')
        .set(auth)
        .expect(200);
      expect(res.body.url).toMatch(/^https:\/\/t\.me\/[^/]+\/[^?]+\?startapp=club_/);
      expect(res.body.url.endsWith('club_' + club.id)).toBe(true);
      await http.get(base + '/customers/consent-link').expect(401);
      const other = await login('OWNER');
      await http
        .get(base + '/customers/consent-link')
        .set(other.auth)
        .expect(403);
    });

    it('naqd to‘ldirish: smena shart, takroriy so‘rov ikki marta qo‘shmaydi, smena jamiga kiradi', async () => {
      const { auth, base, club } = await login('CASHIER');
      const c = await customer();
      const requestId = randomUUID();
      const body = { amount: '5000000', requestId };
      await http
        .put('/me/wallet/clubs/' + club.id)
        .set(c.tma)
        .expect(204);

      await http
        .post(base + '/customers/' + c.userId + '/topup')
        .set(auth)
        .send(body)
        .expect(409);
      await http
        .post(base + '/shifts')
        .set(auth)
        .send({ openingCash: '100000' })
        .expect(201);
      await http
        .post(base + '/customers/' + c.userId + '/topup')
        .set(auth)
        .send(body)
        .expect(402);
      await prisma.club.update({
        where: { id: club.id },
        data: { walletFundingBalance: 5_000_000n },
      });

      const first = await http
        .post(base + '/customers/' + c.userId + '/topup')
        .set(auth)
        .send(body)
        .expect(201);
      expect(first.body).toMatchObject({ amount: '5000000', customer: { balance: '5000000' } });

      // Ikkinchi marta bosish — o'sha to'lov, balans o'zgarmaydi
      const again = await http
        .post(base + '/customers/' + c.userId + '/topup')
        .set(auth)
        .send(body)
        .expect(201);
      expect(again.body.paymentId).toBe(first.body.paymentId);
      expect(again.body.customer.balance).toBe('5000000');

      const entries = await prisma.ledgerEntry.findMany({ where: { refId: first.body.paymentId } });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ type: LedgerType.TOPUP, amount: 5_000_000n });
      expect(
        (await prisma.club.findUniqueOrThrow({ where: { id: club.id } })).walletFundingBalance,
      ).toBe(0n);

      const shift = await http
        .get(base + '/shifts/current')
        .set(auth)
        .expect(200);
      expect(shift.body).toMatchObject({ cashTopups: '5000000', expectedCash: '5100000' });

      // Noto'g'ri summa va boshqa klub xodimi
      await http
        .post(base + '/customers/' + c.userId + '/topup')
        .set(auth)
        .send({ amount: '0', requestId: randomUUID() })
        .expect(400);
      const other = await login('OWNER');
      await http
        .post(base + '/customers/' + c.userId + '/topup')
        .set(other.auth)
        .send({ amount: '100', requestId: randomUUID() })
        .expect(403);
      await http
        .post(base + '/customers/' + randomUUID() + '/topup')
        .set(auth)
        .send({ amount: '100', requestId: randomUUID() })
        .expect(404);
    });
  });

  describe('sessiyalar va hisobotlar', () => {
    it('sessiyalar ro‘yxati, kunlik daromad, bandlik va top mijozlar', async () => {
      const { club, auth, base, pc, agent } = await withPc('OWNER');
      await http
        .post(base + '/shifts')
        .set(auth)
        .send({})
        .expect(201);

      // 1) Naqd sessiya: 3 daqiqa
      let unlocked = waitFor(agent, 'unlocked');
      await http
        .post(base + '/pcs/' + pc.id + '/cash-session')
        .set(auth)
        .send({})
        .expect(201);
      await unlocked;
      for (let i = 0; i < 2; i++) {
        clock.advance(60_000);
        await billing.processDue();
      }
      await http
        .post(base + '/pcs/' + pc.id + '/session/end')
        .set(auth)
        .expect(200);

      // 2) Hamyon sessiyasi: 2 daqiqa
      const c = await customer(undefined, 'Top');
      const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: c.userId } });
      await wallets.credit({ walletId: wallet.id, amount: 100_000n, type: LedgerType.TOPUP });
      await http
        .get('/sessions/qr/' + agent.qr!.token)
        .set(c.tma)
        .expect(200);
      unlocked = waitFor(agent, 'unlocked');
      const ws = await http
        .post('/sessions/start')
        .set(c.tma)
        .send({ token: agent.qr!.token })
        .expect(201);
      await unlocked;
      clock.advance(60_000);
      await billing.processDue();

      // Ro'yxat: yangisi birinchi, filtrlar ishlaydi
      const list = await http
        .get(base + '/sessions')
        .set(auth)
        .expect(200);
      expect(list.body).toHaveLength(2);
      expect(list.body[0]).toMatchObject({
        id: ws.body.id,
        status: 'ACTIVE',
        payMode: 'WALLET',
        pc: { number: 7 },
        user: { id: c.userId, firstName: 'Top' },
        orderCount: 0,
      });
      expect(list.body[1]).toMatchObject({
        payMode: 'CASH',
        status: 'ENDED',
        totalCharged: String(PER_MIN * 3n),
        user: null,
      });
      const cash = await http
        .get(base + '/sessions')
        .query({ payMode: 'CASH' })
        .set(auth)
        .expect(200);
      expect(cash.body).toHaveLength(1);
      const page = await http
        .get(base + '/sessions')
        .query({ limit: 1, cursor: list.body[0].id })
        .set(auth)
        .expect(200);
      expect(page.body[0].id).toBe(list.body[1].id);
      const old = await http
        .get(base + '/sessions')
        .query({ from: '2020-01-01', to: '2020-01-02' })
        .set(auth)
        .expect(200);
      expect(old.body).toEqual([]);

      // Hisobot
      const day = today(clock);
      const rep = await http
        .get(base + '/reports/summary')
        .query({ from: day, to: day })
        .set(auth)
        .expect(200);
      expect(rep.body.days).toHaveLength(1);
      expect(rep.body.totals).toMatchObject({
        cashSessions: String(PER_MIN * 3n),
        walletSessions: String(PER_MIN * 2n),
        revenue: String(PER_MIN * 5n),
        sessionCount: 2,
      });
      expect(rep.body.occupancy).toMatchObject({ pcCount: 1, busyMinutes: 3 });
      // Soatlik: 24 ta soat, yig'indisi umumiy daromadga teng, sessiyalar klub vaqtidagi soatda
      expect(rep.body.hours).toHaveLength(24);
      const hourSum = (rep.body.hours as { revenue: string }[]).reduce(
        (a, h) => a + BigInt(h.revenue),
        0n,
      );
      expect(hourSum).toBe(PER_MIN * 5n);
      const startHour = Number(
        new Intl.DateTimeFormat('en-GB', {
          hour: '2-digit',
          hourCycle: 'h23',
          timeZone: club.timezone,
        }).format(new Date(list.body[1].startedAt)),
      );
      // Hamyon sessiyasi ham shu soatga tushishi mumkin — kamida naqd sessiya summasi
      expect(BigInt(rep.body.hours[startHour].sessions)).toBeGreaterThanOrEqual(PER_MIN * 3n);
      expect(rep.body.occupancy.percent).toBeGreaterThan(0);
      expect(rep.body.topCustomers).toEqual([
        expect.objectContaining({ userId: c.userId, sessions: 1, total: String(PER_MIN * 2n) }),
      ]);
      expect(club.timezone).toBe(rep.body.timezone);

      // Noto'g'ri oraliq; kassir hisobotni ko'rmaydi
      await http
        .get(base + '/reports/summary')
        .query({ from: day, to: '2000-01-01' })
        .set(auth)
        .expect(400);
      const cashier = await login('CASHIER');
      await http
        .get(cashier.base + '/reports/summary')
        .query({ from: day, to: day })
        .set(cashier.auth)
        .expect(403);
    });
  });
});
