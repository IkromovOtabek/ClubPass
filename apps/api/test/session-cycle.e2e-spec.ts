import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LedgerType, SessionStatus } from '@prisma/client';
import { ServerToAdminEvent, WsNamespace, type PcStatusPayload } from '@clubpass/shared';
import { randomInt, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { io } from 'socket.io-client';
import request from 'supertest';
import { FakeAgent } from '../scripts/fake-agent.lib';
import { AppModule } from '../src/app.module';
import { BillingService } from '../src/billing/billing.service';
import { ClockService } from '../src/infra/infra.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { hashAgentKey } from '../src/realtime/agent-key';
import { SessionsService } from '../src/sessions/sessions.service';
import { setupApp } from '../src/setup-app';
import { WalletService } from '../src/wallet/wallet.service';
import { minuteOfDay } from '../src/sessions/tariff-selection';
import { buildInitData, createClubWithStaff } from './factories';

/** Boshqariladigan soat: billing daqiqalarini kutmasdan simulyatsiya qilish uchun. */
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

const PRICE_PER_HOUR = 6_000n; // 100 tiyin / daqiqa
const PER_MIN = 100n;

describe('Sessiya sikli: QR → start → daqiqalik yechim → balans tugashi (e2e)', () => {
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
    // Keyingi test processDue() hisobiga oldingi testning faol sessiyalari aralashmasin
    await prisma.session.updateMany({
      where: { status: SessionStatus.ACTIVE },
      data: { status: SessionStatus.FORCE_ENDED, endReason: 'TEST_CLEANUP' },
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  /** Klub + zona + tarif + agent kaliti bor PC */
  async function setupPc() {
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    await prisma.tariff.create({
      data: { zoneId: zone.id, name: 'Kunduzgi', pricePerHour: PRICE_PER_HOUR },
    });
    const agentKey = 'test-agent-' + randomUUID();
    const pc = await prisma.pc.create({
      data: { clubId: club.id, zoneId: zone.id, number: 1, agentKeyHash: hashAgentKey(agentKey) },
    });
    return { club, zone, pc, agentKey, login, password };
  }

  async function connectAgent(agentKey: string) {
    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    const qr = waitFor(agent, 'qr');
    await agent.connect();
    await qr;
    return agent;
  }

  /** Telegram mijoz: hamyon yaratiladi va balans to'ldiriladi */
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

  async function startSession(agent: FakeAgent, auth: Record<string, string>) {
    const unlocked = waitFor(agent, 'unlocked');
    const res = await http
      .post('/sessions/start')
      .set(auth)
      .send({ token: agent.qr!.token })
      .expect(201);
    await unlocked;
    return res.body as { id: string; balance: string };
  }

  /** Soatni 1 daqiqaga surib billing'ni ishga tushiradi */
  async function nextMinute() {
    clock.advance(60_000);
    return billing.processDue();
  }

  it("to'liq sikl: balans tugaganda sessiya NO_BALANCE bilan yopiladi va PC qulflanadi", async () => {
    const { pc, agentKey } = await setupPc();
    const agent = await connectAgent(agentKey);
    expect(agent.state).toBe('LOCKED');
    expect(agent.qr!.url).toContain('startapp=pc_' + agent.qr!.token);

    // 17 daqiqalik balans (minimal 15 daqiqa talab qilinadi)
    const c = await customer(PER_MIN * 17n);

    const rotated = waitFor(agent, 'qr');
    const preview = await http
      .get('/sessions/qr/' + agent.qr!.token)
      .set(c.auth)
      .expect(200);
    await rotated; // skanerlangan token band qilindi, ekranda yangi QR
    expect(preview.body).toMatchObject({
      canStart: true,
      minRequired: String(PER_MIN * 15n),
      tariff: { pricePerMinute: String(PER_MIN) },
    });

    const usedToken = agent.qr!.token;
    const session = await startSession(agent, c.auth);
    expect(agent.state).toBe('UNLOCKED');
    expect(session.balance).toBe(String(PER_MIN * 16n)); // birinchi daqiqa darhol yechildi
    expect((await prisma.pc.findUniqueOrThrow({ where: { id: pc.id } })).status).toBe('IN_USE');

    // Bir martalik token: qayta ishlatib bo'lmaydi
    await http.post('/sessions/start').set(c.auth).send({ token: usedToken }).expect(410);

    // Vaqti kelmagan — yechim yo'q
    expect((await billing.processDue()).charged).toBe(0);

    const warning = waitFor<{ minutesLeft: number }>(agent, 'warning', 10_000);
    for (let minute = 2; minute <= 17; minute++) {
      const tick = waitFor(agent, 'tick');
      expect((await nextMinute()).charged).toBe(1);
      await tick;
      expect(agent.state).toBe('UNLOCKED');
    }
    expect((await warning).minutesLeft).toBeLessThan(5);
    expect(agent.balance).toBe(0n);

    // 18-daqiqa: balans yo'q → avtomatik yopiladi
    const ended = waitFor<{ reason: string }>(agent, 'ended');
    const newQr = waitFor(agent, 'qr');
    expect((await nextMinute()).ended).toBe(1);
    expect((await ended).reason).toBe('NO_BALANCE');
    await newQr;
    expect(agent.state).toBe('LOCKED');

    const dbSession = await prisma.session.findUniqueOrThrow({ where: { id: session.id } });
    expect(dbSession).toMatchObject({
      status: SessionStatus.ENDED,
      endReason: 'NO_BALANCE',
      chargedMinutes: 17,
      totalCharged: PER_MIN * 17n,
    });
    expect((await prisma.pc.findUniqueOrThrow({ where: { id: pc.id } })).status).toBe('IDLE');

    const charges = await prisma.ledgerEntry.findMany({
      where: { refId: session.id, type: LedgerType.SESSION_CHARGE },
    });
    expect(charges).toHaveLength(17);
    expect(charges.every((e) => e.clubId === pc.clubId)).toBe(true);
    expect((await prisma.wallet.findUniqueOrThrow({ where: { id: c.walletId } })).balance).toBe(0n);
  });

  it('skanerlangan QR egasi uchun band: rotatsiyadan keyin ham ishlaydi, boshqaga 409', async () => {
    const { pc, agentKey } = await setupPc();
    const agent = await connectAgent(agentKey);
    const a = await customer(PER_MIN * 30n);
    const b = await customer(PER_MIN * 30n);
    const scanned = agent.qr!.token;

    const rotated = waitFor(agent, 'qr');
    await http
      .get('/sessions/qr/' + scanned)
      .set(a.auth)
      .expect(200);
    await rotated;
    expect(agent.qr!.token).not.toBe(scanned);

    // Boshqa mijoz shu (eski) kodni ishlata olmaydi
    await http
      .get('/sessions/qr/' + scanned)
      .set(b.auth)
      .expect(409);
    await http.post('/sessions/start').set(b.auth).send({ token: scanned }).expect(409);

    // Odatiy QR rotatsiyasi band qilingan tokenga ta'sir qilmaydi; QR_TOKEN_TTL_SEC o'tsa ham
    const sessions = app.get(SessionsService);
    const again = waitFor(agent, 'qr');
    await sessions.reissueQr(pc.id);
    await again;
    const unlocked = waitFor(agent, 'unlocked');
    await http.post('/sessions/start').set(a.auth).send({ token: scanned }).expect(201);
    await unlocked;
    await http.post('/sessions/start').set(a.auth).send({ token: scanned }).expect(410);
  });

  it("sessiya ochiq PC'ga QR yuborilmaydi; skanerdan keyin chiqqan QR ham bekor bo'ladi", async () => {
    const { pc, agentKey } = await setupPc();
    const agent = await connectAgent(agentKey);
    const a = await customer(PER_MIN * 30n);
    const b = await customer(PER_MIN * 30n);
    const scanned = agent.qr!.token;
    const rotated = waitFor(agent, 'qr');
    await http.get('/sessions/qr/' + scanned).set(a.auth).expect(200);
    await rotated;
    const shown = agent.qr!.token; // skanerdan keyin ekranga chiqqan yangi QR
    const unlocked = waitFor(agent, 'unlocked');
    await http.post('/sessions/start').set(a.auth).send({ token: scanned }).expect(201);
    await unlocked;

    let qrDuringSession = 0;
    agent.on('qr', () => qrDuringSession++);
    // Rotatsiya / boshqa yo'llar band PC'ga QR yubormaydi
    await app.get(SessionsService).reissueQr(pc.id);
    // Ekranda qolgan QR eskirgan: skanerlansa 410, agentga yangi QR ham bormaydi
    await http.get('/sessions/qr/' + shown).set(b.auth).expect(410);
    await new Promise((r) => setTimeout(r, 200));
    expect(qrDuringSession).toBe(0);
  });

  it('balans 15 daqiqaga yetmasa — 402, token yonmaydi', async () => {
    const { agentKey } = await setupPc();
    const agent = await connectAgent(agentKey);
    const c = await customer(PER_MIN * 14n);

    const preview = await http
      .get('/sessions/qr/' + agent.qr!.token)
      .set(c.auth)
      .expect(200);
    expect(preview.body.canStart).toBe(false);
    await http.post('/sessions/start').set(c.auth).send({ token: agent.qr!.token }).expect(402);
    // Token iste'mol qilinmagan — balans to'ldirilsa shu QR bilan boshlash mumkin
    await wallets.credit({ walletId: c.walletId, amount: PER_MIN, type: LedgerType.TOPUP });
    await startSession(agent, c.auth);
  });

  it("mijoz Mini App'dan tugatadi — USER_REQUEST, qayta tugatish idempotent", async () => {
    const { agentKey } = await setupPc();
    const agent = await connectAgent(agentKey);
    const c = await customer(PER_MIN * 30n);
    const session = await startSession(agent, c.auth);

    const active = await http.get('/me/session').set(c.auth).expect(200);
    expect(active.body.session.id).toBe(session.id);

    const ended = waitFor<{ reason: string }>(agent, 'ended');
    await http
      .post('/sessions/' + session.id + '/end')
      .set(c.auth)
      .expect(200);
    expect((await ended).reason).toBe('USER_REQUEST');
    await http
      .post('/sessions/' + session.id + '/end')
      .set(c.auth)
      .expect(200);

    // Boshqa mijoz birovning sessiyasini tugata olmaydi
    const other = await customer(0n);
    await http
      .post('/sessions/' + session.id + '/end')
      .set(other.auth)
      .expect(404);

    const history = await http.get('/me/sessions').set(c.auth).expect(200);
    expect(history.body[0]).toMatchObject({ id: session.id, status: 'ENDED', totalCharged: '100' });
  });

  it('agent ekranidagi "Tugatish" — AGENT_REQUEST', async () => {
    const { agentKey } = await setupPc();
    const agent = await connectAgent(agentKey);
    const c = await customer(PER_MIN * 30n);
    const session = await startSession(agent, c.auth);

    const ended = waitFor<{ reason: string }>(agent, 'ended');
    expect(await agent.requestEnd()).toBe(true);
    expect((await ended).reason).toBe('AGENT_REQUEST');
    const db = await prisma.session.findUniqueOrThrow({ where: { id: session.id } });
    expect(db.endReason).toBe('AGENT_REQUEST');
  });

  it('agent uzilsa — yechim to\'xtaydi, 3 daqiqadan keyin AGENT_OFFLINE, PC OFFLINE', async () => {
    const { pc, agentKey } = await setupPc();
    const agent = await connectAgent(agentKey);
    const c = await customer(PER_MIN * 30n);
    const session = await startSession(agent, c.auth);

    agent.disconnect();
    await new Promise((r) => setTimeout(r, 100));
    expect((await prisma.pc.findUniqueOrThrow({ where: { id: pc.id } })).status).toBe('IN_USE');

    // Qisqa uzilish: sessiya ochiq qoladi, lekin pul yechilmaydi
    expect((await nextMinute()).ended).toBe(0);
    let db = await prisma.session.findUniqueOrThrow({ where: { id: session.id } });
    expect(db).toMatchObject({ status: 'ACTIVE', chargedMinutes: 1 });

    // paidUntil'dan 3 daqiqadan ko'p o'tdi — yopiladi
    clock.advance(3 * 60_000 + 1_000);
    expect((await billing.processDue()).ended).toBe(1);
    db = await prisma.session.findUniqueOrThrow({ where: { id: session.id } });
    expect(db).toMatchObject({ endReason: 'AGENT_OFFLINE', chargedMinutes: 1 });
    expect((await prisma.pc.findUniqueOrThrow({ where: { id: pc.id } })).status).toBe('OFFLINE');
  });

  it('qisqa uzilishdan keyin qaytgan agent: sessiya davom etadi, oraliq uchun pul olinmaydi', async () => {
    const { agentKey } = await setupPc();
    const agent = await connectAgent(agentKey);
    const c = await customer(PER_MIN * 30n);
    const session = await startSession(agent, c.auth);
    agent.disconnect();
    await new Promise((r) => setTimeout(r, 100));

    // 2 daqiqa uzilish (paidUntil 1 daqiqa oldin o'tgan)
    clock.advance(2 * 60_000);
    expect((await billing.processDue()).ended).toBe(0);

    const again = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(again);
    const unlocked = waitFor(again, 'unlocked');
    await again.connect();
    await unlocked;
    expect(again.sessionId).toBe(session.id);

    const db = await prisma.session.findUniqueOrThrow({ where: { id: session.id } });
    expect(db.status).toBe('ACTIVE');
    expect(db.chargedMinutes).toBe(2);
    expect(db.totalCharged).toBe(PER_MIN * 2n);
    // Keyingi daqiqa hozirdan boshlanadi, qulf turgan 1 daqiqa o'ynalgan vaqtga kirmaydi
    expect(db.paidUntil.getTime()).toBe(clock.now().getTime() + 60_000);
    expect(db.pausedMs).toBe(60_000);
  });

  it('server kech qolgan tick (paidUntil o\'tgan, agent onlayn) — daqiqa hozirdan, sessiya yopilmaydi', async () => {
    const { agentKey } = await setupPc();
    const agent = await connectAgent(agentKey);
    const c = await customer(PER_MIN * 30n);
    const session = await startSession(agent, c.auth);

    clock.advance(2 * 60_000); // billing 2 daqiqa ishlamadi (Redis/server to'xtagan)
    const r = await billing.processDue();
    expect(r.ended).toBe(0);
    const db = await prisma.session.findUniqueOrThrow({ where: { id: session.id } });
    expect(db).toMatchObject({ status: 'ACTIVE', chargedMinutes: 2 });
    expect(db.paidUntil.getTime()).toBe(clock.now().getTime() + 60_000);
  });

  it("daqiqa paidUntil'dan oldin yechiladi va paidUntil surilmaydi (agent qulflanmaydi)", async () => {
    const { agentKey } = await setupPc();
    const agent = await connectAgent(agentKey);
    const c = await customer(PER_MIN * 30n);
    const session = await startSession(agent, c.auth);
    const first = (await prisma.session.findUniqueOrThrow({ where: { id: session.id } })).paidUntil;

    // 5 daqiqa davomida tick har safar paidUntil'dan 10 s oldin keladi
    for (let i = 1; i <= 5; i++) {
      const paid = (await prisma.session.findUniqueOrThrow({ where: { id: session.id } })).paidUntil;
      clock.advance(paid.getTime() - 20_000 - clock.now().getTime());
      expect((await billing.processDue()).charged).toBe(0);
      clock.advance(10_000);
      expect((await billing.processDue()).charged).toBe(1);
    }
    const db = await prisma.session.findUniqueOrThrow({ where: { id: session.id } });
    expect(db.paidUntil.getTime()).toBe(first.getTime() + 5 * 60_000);
    expect(db.pausedMs).toBe(0);
  });

  it('qayta ulangan agent joriy sessiyani oladi (resync)', async () => {
    const { agentKey } = await setupPc();
    const agent = await connectAgent(agentKey);
    const c = await customer(PER_MIN * 30n);
    const session = await startSession(agent, c.auth);
    agent.disconnect();

    const again = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(again);
    const unlocked = waitFor(again, 'unlocked');
    const ready = await again.connect();
    expect(ready.status).toBe('IN_USE');
    await unlocked;
    expect(again.sessionId).toBe(session.id);
  });

  it("noto'g'ri agent kaliti — ulanish rad etiladi", async () => {
    const agent = new FakeAgent({
      serverUrl,
      agentKey: 'wrong-key-' + randomUUID(),
      timers: false,
    });
    agents.push(agent);
    await expect(agent.connect()).rejects.toThrow();
  });

  it("admin WS: xodim o'z klubi PC holatini real vaqtda oladi", async () => {
    const { pc, agentKey, login, password } = await setupPc();
    const { body } = await http.post('/auth/admin/login').send({ login, password }).expect(200);

    const admin = io(serverUrl + WsNamespace.Admin, {
      auth: { token: body.accessToken },
      transports: ['websocket'],
    });
    try {
      await new Promise<void>((resolve, reject) => {
        admin.on('connect', () => resolve());
        admin.on('connect_error', reject);
      });
      const status = new Promise<PcStatusPayload>((resolve) =>
        admin.on(ServerToAdminEvent.PcStatus, (p: PcStatusPayload) => {
          if (p.pcId === pc.id) resolve(p);
        }),
      );
      await connectAgent(agentKey);
      expect(await status).toMatchObject({ pcId: pc.id, status: 'IDLE' });
    } finally {
      admin.disconnect();
    }
  });

  it('admin agent kalitini almashtiradi: eski kalit ishlamaydi', async () => {
    const { club, pc, agentKey, login, password } = await setupPc();
    const { body } = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const res = await http
      .post('/clubs/' + club.id + '/pcs/' + pc.id + '/agent-key')
      .set('Authorization', 'Bearer ' + body.accessToken)
      .expect(201);
    expect(res.body.agentKey).toMatch(/^cpa_/);

    const old = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(old);
    await expect(old.connect()).rejects.toThrow();
    await connectAgent(res.body.agentKey);
  });
  it("tarif oynasi sessiya o'rtasida boshlansa, keyingi daqiqalar yangi narxda yechiladi", async () => {
    const { zone, pc, agentKey } = await setupPc();
    // 2 daqiqadan keyin boshlanadigan "tungi" oyna: 12 000 / soat = 200 tiyin / daqiqa
    const from = (minuteOfDay(clock.now(), 'Asia/Tashkent') + 2) % 1440;
    const night = await prisma.tariff.create({
      data: {
        zoneId: zone.id,
        name: 'Tungi',
        pricePerHour: 12_000n,
        activeFromMin: from,
        activeToMin: (from + 60) % 1440,
      },
    });
    const agent = await connectAgent(agentKey);
    const c = await customer(PER_MIN * 50n);
    const s = await startSession(agent, c.auth);

    // 2-daqiqa hali kunduzgi oynada boshlanadi
    const first = waitFor<{ pricePerMinute?: string }>(agent, 'tick');
    expect((await nextMinute()).charged).toBe(1);
    expect((await first).pricePerMinute).toBe('100');
    // 3-daqiqa tungi oynada: narx 200, agentga yangi narx boradi
    const tick = waitFor<{ pricePerMinute?: string }>(agent, 'tick');
    expect((await nextMinute()).charged).toBe(1);
    expect((await tick).pricePerMinute).toBe('200');

    const charges = await prisma.ledgerEntry.findMany({
      where: { refId: s.id, type: LedgerType.SESSION_CHARGE },
      orderBy: { createdAt: 'asc' },
    });
    expect(charges.map((e) => -e.amount)).toEqual([PER_MIN, PER_MIN, 200n]);
    const row = await prisma.session.findUniqueOrThrow({ where: { id: s.id } });
    expect(row).toMatchObject({ pricePerMinute: 200n, tariffId: night.id, totalCharged: 400n });
    expect(row.pcId).toBe(pc.id);
  });
});
