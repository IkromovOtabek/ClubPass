import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LedgerType, SessionStatus } from '@prisma/client';
import { randomInt, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { FakeAgent } from '../scripts/fake-agent.lib';
import { AppModule } from '../src/app.module';
import { verifyAgentPin } from '../src/clubs/agent-pin';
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

describe("Agent: ro'yxatdan o'tish, admin buyruqlari, texnik rejim PIN'i (e2e)", () => {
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

  async function setup(role: 'OWNER' | 'ADMIN' | 'CASHIER' = 'OWNER') {
    const { club, login, password } = await createClubWithStaff(prisma, role);
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    await prisma.tariff.create({ data: { zoneId: zone.id, name: 'Kun', pricePerHour: 6_000n } });
    const agentKey = 'test-agent-' + randomUUID();
    const pc = await prisma.pc.create({
      data: { clubId: club.id, zoneId: zone.id, number: 7, agentKeyHash: hashAgentKey(agentKey) },
    });
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (res.body.accessToken as string) };
    return { club, pc, agentKey, auth, base: '/clubs/' + club.id + '/pcs/' + pc.id };
  }

  async function connect(agentKey: string) {
    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    const qr = waitFor(agent, 'qr');
    const ready = await agent.connect();
    if (ready.status === 'IDLE') await qr;
    return agent;
  }

  describe("ro'yxatdan o'tish kodi", () => {
    it("kod bilan yangi kalit olinadi, eski kalit bekor bo'ladi, kod bir martalik", async () => {
      const { pc, agentKey, auth, base } = await setup();
      const old = await connect(agentKey);
      const kicked = new Promise<void>((resolve) => old.once('log', () => resolve()));

      const issued = await http
        .post(base + '/pairing-code')
        .set(auth)
        .expect(201);
      expect(issued.body.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);

      const paired = await http
        .post('/agent/pair')
        .send({ code: (issued.body.code as string).toLowerCase(), hostname: 'PC-07' })
        .expect(200);
      expect(paired.body).toMatchObject({ pcId: pc.id, pcNumber: 7 });
      expect(paired.body.agentKey).toMatch(/^cpa_/);
      await kicked; // eski kalit bilan ulangan agent uzildi

      const fresh = await connect(paired.body.agentKey as string);
      expect(fresh.pc?.pcId).toBe(pc.id);
      await expect(connect(agentKey)).rejects.toThrow();

      await http.post('/agent/pair').send({ code: issued.body.code }).expect(410);
    });

    it("yangi kod oldingisini bekor qiladi; noto'g'ri kod 400/410", async () => {
      const { auth, base } = await setup();
      const first = await http
        .post(base + '/pairing-code')
        .set(auth)
        .expect(201);
      const second = await http
        .post(base + '/pairing-code')
        .set(auth)
        .expect(201);
      await http.post('/agent/pair').send({ code: first.body.code }).expect(410);
      await http.post('/agent/pair').send({ code: 'abc' }).expect(400);
      await http.post('/agent/pair').send({ code: second.body.code }).expect(200);
    });

    it("kassir kod ololmaydi, boshqa klub PC'si — 404", async () => {
      const cashier = await setup('CASHIER');
      await http
        .post(cashier.base + '/pairing-code')
        .set(cashier.auth)
        .expect(403);
      const other = await setup();
      await http
        .post('/clubs/' + other.club.id + '/pcs/' + cashier.pc.id + '/pairing-code')
        .set(other.auth)
        .expect(404);
    });
  });

  describe('PC buyruqlari', () => {
    it('unlock: sessiyasiz ochadi (MAINTENANCE), lock: qulf va yangi QR', async () => {
      const { pc, agentKey, auth, base } = await setup();
      const agent = await connect(agentKey);

      const unlocked = waitFor(agent, 'pc.unlock');
      const res = await http
        .post(base + '/command')
        .set(auth)
        .send({ action: 'unlock' })
        .expect(200);
      await unlocked;
      expect(res.body.status).toBe('MAINTENANCE');
      expect(agent.state).toBe('UNLOCKED');

      const locked = waitFor(agent, 'pc.lock');
      const qr = waitFor(agent, 'qr');
      const res2 = await http
        .post(base + '/command')
        .set(auth)
        .send({ action: 'lock' })
        .expect(200);
      expect(await locked).toEqual({ maintenance: false });
      await qr;
      expect(res2.body.status).toBe('IDLE');
      expect(agent.state).toBe('LOCKED');
      expect((await prisma.pc.findUniqueOrThrow({ where: { id: pc.id } })).status).toBe('IDLE');
    });

    it('lock faol sessiyani ADMIN sababi bilan majburan tugatadi; band PC ochilmaydi', async () => {
      const { pc, agentKey, auth, base } = await setup();
      const agent = await connect(agentKey);

      const tgId = randomInt(1, 2 ** 47);
      const tma = { Authorization: 'tma ' + buildInitData({ id: tgId, first_name: 'M' }) };
      const me = await http.get('/me').set(tma).expect(200);
      const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: me.body.id } });
      await wallets.credit({ walletId: wallet.id, amount: 100_000n, type: LedgerType.TOPUP });
      await http
        .get('/sessions/qr/' + agent.qr!.token)
        .set(tma)
        .expect(200);
      const started = waitFor(agent, 'unlocked');
      const session = await http
        .post('/sessions/start')
        .set(tma)
        .send({ token: agent.qr!.token })
        .expect(201);
      await started;

      await http
        .post(base + '/command')
        .set(auth)
        .send({ action: 'unlock' })
        .expect(409);
      await http
        .post(base + '/command')
        .set(auth)
        .send({ action: 'reboot' })
        .expect(409);

      const ended = waitFor<{ reason: string }>(agent, 'ended');
      await http
        .post(base + '/command')
        .set(auth)
        .send({ action: 'lock' })
        .expect(200);
      expect((await ended).reason).toBe('ADMIN');
      const s = await prisma.session.findUniqueOrThrow({ where: { id: session.body.id } });
      expect(s.status).toBe('FORCE_ENDED');
      expect((await prisma.pc.findUniqueOrThrow({ where: { id: pc.id } })).status).toBe('IDLE');
    });

    it("reboot agentga boradi; agent ulanmagan bo'lsa 409; validatsiya va rol", async () => {
      const { agentKey, auth, base } = await setup();
      await http
        .post(base + '/command')
        .set(auth)
        .send({ action: 'reboot' })
        .expect(409);
      const agent = await connect(agentKey);
      const reboot = waitFor(agent, 'pc.reboot');
      await http
        .post(base + '/command')
        .set(auth)
        .send({ action: 'reboot' })
        .expect(200);
      await reboot;
      await http
        .post(base + '/command')
        .set(auth)
        .send({ action: 'format' })
        .expect(400);

      const cashier = await setup('CASHIER');
      await http
        .post(cashier.base + '/command')
        .set(cashier.auth)
        .send({ action: 'lock' })
        .expect(403);
    });

    it('texnik rejim (PATCH maintenance) agentga "texnik xizmat" qulfini yuboradi', async () => {
      const { agentKey, auth, club, pc } = await setup();
      const agent = await connect(agentKey);
      const locked = waitFor(agent, 'pc.lock');
      await http
        .patch('/clubs/' + club.id + '/pcs/' + pc.id)
        .set(auth)
        .send({ maintenance: true })
        .expect(200);
      expect(await locked).toEqual({ maintenance: true });
      expect(agent.maintenance).toBe(true);

      // Qayta ulanganda ham texnik xizmat ekrani
      agent.disconnect();
      const again = await connect(agentKey);
      expect(again.maintenance).toBe(true);
    });
  });

  describe("texnik rejim PIN'i", () => {
    it("PIN hash'i agentga ready va agent.config orqali boradi, javobda faqat hasAgentPin", async () => {
      const { agentKey, auth, club } = await setup();
      const agent = await connect(agentKey);
      expect(agent.config).toEqual({ adminPin: null, background: null });

      const config = waitFor<{ adminPin: { salt: string; iterations: number; hash: string } }>(
        agent,
        'config',
      );
      const res = await http
        .patch('/clubs/' + club.id)
        .set(auth)
        .send({ agentPin: '4821' })
        .expect(200);
      expect(res.body.hasAgentPin).toBe(true);
      expect(res.body).not.toHaveProperty('agentPinHash');
      const pin = (await config).adminPin;
      expect(verifyAgentPin('4821', pin)).toBe(true);
      expect(verifyAgentPin('0000', pin)).toBe(false);

      agent.disconnect();
      const again = await connect(agentKey);
      expect(again.config?.adminPin).toEqual(pin);

      const removed = waitFor(again, 'config');
      await http
        .patch('/clubs/' + club.id)
        .set(auth)
        .send({ agentPin: null })
        .expect(200);
      expect(await removed).toEqual({ adminPin: null, background: null });
      await http
        .patch('/clubs/' + club.id)
        .set(auth)
        .send({ agentPin: '12' })
        .expect(400);
    });

    it("ekran foni agentga ready va agent.config orqali boradi; faqat egasi o'zgartiradi", async () => {
      const { agentKey, auth, club } = await setup();
      const agent = await connect(agentKey);
      expect(agent.config?.background).toBeNull();

      const config = waitFor<{ background: string | null }>(agent, 'config');
      const res = await http
        .patch('/clubs/' + club.id)
        .set(auth)
        .send({ pcBackground: 'aurora' })
        .expect(200);
      expect(res.body.pcBackground).toBe('aurora');
      expect((await config).background).toBe('aurora');

      const url = 'https://cdn.example.com/bg.jpg';
      await http
        .patch('/clubs/' + club.id)
        .set(auth)
        .send({ pcBackground: url })
        .expect(200);
      agent.disconnect();
      const again = await connect(agentKey);
      expect(again.config?.background).toBe(url);

      for (const bad of ['http://x.uz/a.jpg', 'rainbow', '']) {
        await http
          .patch('/clubs/' + club.id)
          .set(auth)
          .send({ pcBackground: bad })
          .expect(400);
      }
      await http
        .patch('/clubs/' + club.id)
        .set(auth)
        .send({ pcBackground: null })
        .expect(200);

      const admin = await setup('ADMIN');
      await http
        .patch('/clubs/' + admin.club.id)
        .set(admin.auth)
        .send({ pcBackground: 'neon' })
        .expect(403);
    });
  });
});
