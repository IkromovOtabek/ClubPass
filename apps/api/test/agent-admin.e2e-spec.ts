import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LedgerType, SessionStatus } from '@prisma/client';
import { randomInt, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { DEFAULT_PC_SECURITY, ServerToAdminEvent, WsNamespace } from '@clubpass/shared';
import { io, type Socket } from 'socket.io-client';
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
  const desktops: Socket[] = [];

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
    for (const socket of desktops.splice(0)) socket.disconnect();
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
    const ready = await agent.connect();
    if (ready.status === 'IDLE' && !agent.qr) await waitFor(agent, 'qr');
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
        .send({ action: 'unlock', reason: 'Texnik tekshiruv' })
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
        .send({ action: 'unlock', reason: 'Texnik tekshiruv' })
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

    it("texnik rejimdagi PC agenti uzilsa ro'yxatda online: false, holat saqlanadi", async () => {
      const { agentKey, auth, club, pc } = await setup();
      const agent = await connect(agentKey);
      await http
        .patch('/clubs/' + club.id + '/pcs/' + pc.id)
        .set(auth)
        .send({ maintenance: true })
        .expect(200);
      const list = () =>
        http
          .get('/clubs/' + club.id + '/pcs')
          .set(auth)
          .expect(200);
      expect((await list()).body[0]).toMatchObject({ status: 'MAINTENANCE', online: true });

      agent.disconnect();
      let row: { status: string; online: boolean } | undefined;
      for (let i = 0; i < 30; i++) {
        row = (await list()).body[0];
        if (row?.online === false) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(row).toMatchObject({ status: 'MAINTENANCE', online: false });
    });
  });

  describe("texnik rejim PIN'i", () => {
    it("PIN hash'i agentga ready va agent.config orqali boradi, javobda faqat hasAgentPin", async () => {
      const { agentKey, auth, club } = await setup();
      const agent = await connect(agentKey);
      expect(agent.config).toEqual({
        adminPin: null,
        background: null,
        theme: null,
        themeOptions: null,
        blockedApps: [],
        pcSecurity: DEFAULT_PC_SECURITY,
      });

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
      expect(await removed).toEqual({
        adminPin: null,
        background: null,
        theme: null,
        themeOptions: null,
      });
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

    it("ekran shabloni agentga ready va agent.config orqali boradi; faqat ma'lum shablon, faqat egasi", async () => {
      const { agentKey, auth, club } = await setup();
      const agent = await connect(agentKey);
      expect(agent.config?.theme).toBeNull();

      const config = waitFor<{ theme: string | null; background: string | null }>(agent, 'config');
      const res = await http
        .patch('/clubs/' + club.id)
        .set(auth)
        .send({ pcTheme: 'cinema' })
        .expect(200);
      expect(res.body.pcTheme).toBe('cinema');
      expect(await config).toMatchObject({ theme: 'cinema', background: null });
      agent.disconnect();
      const again = await connect(agentKey);
      expect(again.config?.theme).toBe('cinema');

      await http.patch('/clubs/' + club.id).set(auth).send({ pcTheme: 'retro' }).expect(400);
      await http.patch('/clubs/' + club.id).set(auth).send({ pcTheme: null }).expect(200);

      const admin = await setup('ADMIN');
      await http
        .patch('/clubs/' + admin.club.id)
        .set(admin.auth)
        .send({ pcTheme: 'minimal' })
        .expect(403);
    });

    it("tema moslamalari saqlanadi, agentga boradi va null bilan tozalanadi; noto'g'risi 400", async () => {
      const { agentKey, auth, club } = await setup();
      const agent = await connect(agentKey);
      expect(agent.config?.themeOptions ?? null).toBeNull();

      const opts = { primary: '#22D3EE', tileSize: 'L', shape: 'rounded', banner: false };
      const config = waitFor<{ theme: string | null; themeOptions: unknown }>(agent, 'config');
      const res = await http
        .patch('/clubs/' + club.id)
        .set(auth)
        .send({ pcTheme: 'arena', pcThemeOptions: opts })
        .expect(200);
      expect(res.body.pcThemeOptions).toEqual(opts);
      expect(await config).toMatchObject({ theme: 'arena', themeOptions: opts });
      agent.disconnect();
      const again = await connect(agentKey);
      expect(again.config?.themeOptions).toEqual(opts);

      await http
        .patch('/clubs/' + club.id)
        .set(auth)
        .send({ pcThemeOptions: { primary: 'qizil' } })
        .expect(400);
      const cleared = await http
        .patch('/clubs/' + club.id)
        .set(auth)
        .send({ pcThemeOptions: null })
        .expect(200);
      expect(cleared.body.pcThemeOptions).toBeNull();
    });
  });
  describe("PC holati va quvvat (nosozliklar, o'chirish, Wake-on-LAN)", () => {
    /** Shu klubga ikkinchi PC (relay) */
    async function secondPc(clubId: string, zoneId: string) {
      const key = 'test-agent-' + randomUUID();
      const pc = await prisma.pc.create({
        data: { clubId, zoneId, number: 8, agentKeyHash: hashAgentKey(key) },
      });
      return { pc, key };
    }

    it("holat saqlanadi, MAC yoziladi, nosozliklar ro'yxatda; kassir PATCH qila olmaydi", async () => {
      const { agentKey, auth, pc, club } = await setup();
      const agent = await connect(agentKey);
      expect(
        await agent.health({
          macAddress: 'aa-bb-cc-dd-ee-01',
          diskFreePct: 4,
          cpuTempC: 70,
          mouse: false,
          keyboard: true,
        }),
      ).toEqual({ ok: true });
      expect(await agent.health({ diskFreePct: 500 } as never)).toEqual({ ok: false });

      const list = await http
        .get('/clubs/' + club.id + '/pcs')
        .set(auth)
        .expect(200);
      const row = (list.body as { id: string; macAddress: string; health: unknown }[]).find(
        (p) => p.id === pc.id,
      )!;
      expect(row.macAddress).toBe('AA:BB:CC:DD:EE:01');
      expect(row.health).toEqual({ diskFreePct: 4, cpuTempC: 70, mouse: false, keyboard: true });

      // MAC qo'lda: noto'g'ri format — 400, null bilan o'chiriladi
      await http
        .patch('/clubs/' + club.id + '/pcs/' + pc.id)
        .set(auth)
        .send({ macAddress: 'xyz' })
        .expect(400);
      await http
        .patch('/clubs/' + club.id + '/pcs/' + pc.id)
        .set(auth)
        .send({ macAddress: null })
        .expect(200);
    });

    it("o'chirish buyrug'i agentga boradi", async () => {
      const { agentKey, auth, base } = await setup();
      const agent = await connect(agentKey);
      const shutdown = waitFor(agent, 'pc.shutdown');
      await http
        .post(base + '/command')
        .set(auth)
        .send({ action: 'shutdown' })
        .expect(200);
      await shutdown;
    });

    it("yoqish: boshqa onlayn PC orqali WoL; MAC yoki relay bo'lmasa 409", async () => {
      const { agentKey, auth, base, pc, club } = await setup();
      // PC onlayn — yoqib bo'lmaydi
      const target = await connect(agentKey);
      await http
        .post(base + '/command')
        .set(auth)
        .send({ action: 'wake' })
        .expect(409);
      target.disconnect();
      await new Promise((r) => setTimeout(r, 100));

      // MAC yo'q
      await http
        .post(base + '/command')
        .set(auth)
        .send({ action: 'wake' })
        .expect(409);
      await prisma.pc.update({ where: { id: pc.id }, data: { macAddress: 'AA:BB:CC:DD:EE:07' } });
      // Relay yo'q (klubda boshqa onlayn PC yo'q)
      await http
        .post(base + '/command')
        .set(auth)
        .send({ action: 'wake' })
        .expect(409);

      const relayPc = await secondPc(club.id, pc.zoneId);
      const relay = await connect(relayPc.key);
      const wake = waitFor<{ targetPcId: string; mac: string }>(relay, 'pc.wake');
      const res = await http
        .post(base + '/command')
        .set(auth)
        .send({ action: 'wake' })
        .expect(200);
      expect(res.body.relayPcIds).toEqual([relayPc.pc.id]);
      expect(await wake).toEqual({ targetPcId: pc.id, mac: 'AA:BB:CC:DD:EE:07' });
    });

    async function desktop(auth: { Authorization: string }, desktopWakeClubId?: string) {
      const socket = io(serverUrl + WsNamespace.Admin, {
        auth: { token: auth.Authorization.slice(7), desktopWakeClubId },
        transports: ['websocket'],
        reconnection: false,
      });
      desktops.push(socket);
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('connect_error', reject);
      });
      return socket;
    }

    it('faqat ruxsatli, shu klubni tanlagan Desktop signal oladi', async () => {
      const { auth, pc, club, base } = await setup();
      const other = await setup();
      const mac = 'AA:BB:CC:DD:EE:10';
      await prisma.pc.update({ where: { id: pc.id }, data: { macAddress: mac } });
      const unexpected = vi.fn();
      (await desktop(auth)).on(ServerToAdminEvent.DesktopWake, unexpected);
      (await desktop(other.auth, club.id)).on(ServerToAdminEvent.DesktopWake, unexpected);
      const wake = () =>
        http
          .post(base + '/command')
          .set(auth)
          .send({ action: 'wake' });
      expect((await wake().expect(409)).body.code).toBe('WAKE_NO_RELAY');

      const relay = await desktop(auth, club.id);
      let received: unknown;
      relay.on(ServerToAdminEvent.DesktopWake, (payload, ack) => {
        received = payload;
        ack(true);
      });
      // Ikkinchi Desktop xatosi birinchi muvaffaqiyatni bekor qilmaydi.
      (await desktop(auth, club.id)).on(ServerToAdminEvent.DesktopWake, (_, ack) => ack(false));
      expect((await wake().expect(200)).body).toMatchObject({ desktopRelay: true, relayPcIds: [] });
      expect(received).toEqual({ clubId: club.id, targetPcId: pc.id, mac });
      expect(unexpected).not.toHaveBeenCalled();
    });

    it('Desktop xatosi yoki javobsiz qolishi sessiya saqlamaydi, qayta urinish ochadi', async () => {
      const { agentKey, auth, pc, club, base } = await setup();
      await prisma.pc.update({ where: { id: pc.id }, data: { macAddress: 'AA:BB:CC:DD:EE:10' } });
      await http
        .post('/clubs/' + club.id + '/shifts')
        .set(auth)
        .send({})
        .expect(201);
      const relay = await desktop(auth, club.id);
      const start = () =>
        http
          .post(base + '/cash-session')
          .set(auth)
          .send({ prepaidMinutes: 10 });
      relay.once(ServerToAdminEvent.DesktopWake, (_, ack) => ack(false));
      expect((await start().expect(409)).body.code).toBe('WAKE_DESKTOP_FAILED');
      expect((await start().expect(409)).body.code).toBe('WAKE_DESKTOP_FAILED');
      relay.once(ServerToAdminEvent.DesktopWake, (_, ack) => ack(true));
      expect((await start().expect(201)).body).toMatchObject({ pending: true, desktopRelay: true });
      await start().expect(409);
      const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
      agents.push(agent);
      const unlocked = waitFor(agent, 'unlocked');
      await agent.connect();
      expect(await unlocked).toMatchObject({ payMode: 'CASH', prepaidMinutes: 10 });
    });

    it("o'chiq PC'ga naqd sessiya: yoqiladi, agent ulanganda avtomatik ochiladi", async () => {
      const { agentKey, auth, base, pc, club } = await setup('ADMIN');
      await prisma.pc.update({ where: { id: pc.id }, data: { macAddress: 'AA:BB:CC:DD:EE:17' } });
      const relayPc = await secondPc(club.id, pc.zoneId);
      const relay = await connect(relayPc.key);
      await http
        .post('/clubs/' + club.id + '/shifts')
        .set(auth)
        .send({})
        .expect(201);

      const wake = waitFor(relay, 'pc.wake');
      const res = await http
        .post(base + '/cash-session')
        .set(auth)
        .send({ prepaidMinutes: 10 })
        .expect(201);
      expect(res.body).toMatchObject({ pending: true, relayPcIds: [relayPc.pc.id] });
      await wake;

      // Kompyuter yondi — agent ulanadi va sessiya o'zi ochiladi
      const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
      agents.push(agent);
      const unlocked = waitFor<{ payMode: string; prepaidMinutes: number }>(agent, 'unlocked');
      await agent.connect();
      expect(await unlocked).toMatchObject({ payMode: 'CASH', prepaidMinutes: 10 });
      const s = await prisma.session.findFirstOrThrow({ where: { pcId: pc.id } });
      expect(s.status).toBe(SessionStatus.ACTIVE);
    });
  });
  describe('fon rasmini yuklash', () => {
    const PNG = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    );

    it("egasi rasm yuklaydi: agentga boradi, ochiq o'qiladi, eskisi tozalanadi", async () => {
      const { agentKey, auth, club } = await setup();
      const agent = await connect(agentKey);
      const url = '/clubs/' + club.id + '/background';

      const config = waitFor<{ background: string | null }>(agent, 'config');
      const first = await http
        .post(url)
        .set(auth)
        .attach('file', PNG, { filename: 'fon.png', contentType: 'image/png' })
        .expect(201);
      const bg1 = first.body.pcBackground as string;
      expect(bg1).toMatch(/^asset:[0-9a-f-]{36}$/);
      expect((await config).background).toBe(bg1);

      const id1 = bg1.slice('asset:'.length);
      const file = await http.get('/assets/' + id1).expect(200);
      expect(file.headers['content-type']).toBe('image/png');
      expect(Buffer.compare(file.body as Buffer, PNG)).toBe(0);

      // Rasm emas (mimetype aldangan bo'lsa ham) va fayl yo'q — 400
      await http
        .post(url)
        .set(auth)
        .attach('file', Buffer.from('<svg/>'), { filename: 'x.png', contentType: 'image/png' })
        .expect(400);
      await http.post(url).set(auth).expect(400);

      // Ikkinchi yuklash — birinchisi o'chiriladi
      const second = await http
        .post(url)
        .set(auth)
        .attach('file', PNG, { filename: 'fon2.png', contentType: 'image/png' })
        .expect(201);
      await http.get('/assets/' + id1).expect(404);

      // Boshqa klubning fayli bilan PATCH — 400; tayyor fonga o'tilsa fayl o'chadi
      const other = await setup();
      const otherUp = await http
        .post('/clubs/' + other.club.id + '/background')
        .set(other.auth)
        .attach('file', PNG, { filename: 'o.png', contentType: 'image/png' })
        .expect(201);
      await http
        .patch('/clubs/' + club.id)
        .set(auth)
        .send({ pcBackground: otherUp.body.pcBackground })
        .expect(400);
      await http
        .patch('/clubs/' + club.id)
        .set(auth)
        .send({ pcBackground: 'neon' })
        .expect(200);
      const id2 = (second.body.pcBackground as string).slice('asset:'.length);
      await http.get('/assets/' + id2).expect(404);
    });

    it('administrator va kassir rasm yuklay olmaydi', async () => {
      const { auth, club } = await setup('ADMIN');
      await http
        .post('/clubs/' + club.id + '/background')
        .set(auth)
        .attach('file', PNG, { filename: 'fon.png', contentType: 'image/png' })
        .expect(403);
    });
  });
});
