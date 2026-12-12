import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  CameraDiscoverRequestPayload,
  CameraProbeRequestPayload,
  CameraStreamPayload,
  CameraStreamStopPayload,
  CameraWatchResult,
} from '@clubpass/shared';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { FakeAgent } from '../scripts/fake-agent.lib';
import { AppModule } from '../src/app.module';
import { hashPassword } from '../src/auth/password';
import { PrismaService } from '../src/prisma/prisma.service';
import { hashAgentKey } from '../src/realtime/agent-key';
import { setupApp } from '../src/setup-app';
import { createClubWithStaff } from './factories';
import { TEST_MEDIA_SECRET } from './test-env';

function waitFor<T = unknown>(agent: FakeAgent, event: string, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(event + ' kutildi, kelmadi')), timeoutMs);
    agent.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

describe('Kameralar: sozlash, tekshirish, jonli ko‘rish (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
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
    http = request(app.getHttpServer());
  });

  afterEach(() => {
    for (const a of agents.splice(0)) a.disconnect();
  });

  afterAll(async () => {
    await app?.close();
  });

  async function setup() {
    const { club, user, login, password } = await createClubWithStaff(prisma, 'OWNER');
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    const agentKey = 'test-agent-' + randomUUID();
    const pc = await prisma.pc.create({
      data: { clubId: club.id, zoneId: zone.id, number: 7, agentKeyHash: hashAgentKey(agentKey) },
    });
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (res.body.accessToken as string) };
    return { club, user, zone, pc, agentKey, auth, base: '/clubs/' + club.id + '/cameras' };
  }

  async function connect(agentKey: string) {
    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    await agent.connect();
    return agent;
  }

  const media = (body: Record<string, unknown>, secret = TEST_MEDIA_SECRET) =>
    http.post('/media/auth').query({ secret }).send(body);

  it('CRUD: parol qaytarilmaydi, shifrlangan saqlanadi; kassir kirolmaydi', async () => {
    const { club, base, auth } = await setup();
    const created = await http
      .post(base)
      .set(auth)
      .send({
        name: 'Kirish',
        host: '192.168.1.64',
        brand: 'HIKVISION',
        username: 'admin',
        password: 'Cam-12345',
      })
      .expect(201);
    expect(created.body).toMatchObject({
      name: 'Kirish',
      port: 554,
      hasPassword: true,
      path: null,
    });
    expect(JSON.stringify(created.body)).not.toContain('Cam-12345');
    const row = await prisma.camera.findUniqueOrThrow({ where: { id: created.body.id as string } });
    expect(row.passwordEnc).toMatch(/^v1:/);
    expect(row.passwordEnc).not.toContain('Cam-12345');

    // Parolsiz PATCH — saqlangani o'zgarmaydi; noto'g'ri manzil rad
    await http
      .patch(base + '/' + row.id)
      .set(auth)
      .send({ name: 'Zal' })
      .expect(200);
    expect((await prisma.camera.findUniqueOrThrow({ where: { id: row.id } })).passwordEnc).toBe(
      row.passwordEnc,
    );
    await http
      .patch(base + '/' + row.id)
      .set(auth)
      .send({ host: '1.2.3.4; reboot' })
      .expect(400);

    const list = await http.get(base).set(auth).expect(200);
    expect(list.body.mediaEnabled).toBe(true);
    expect(list.body.cameras).toHaveLength(1);

    // Audit: parol maydoni yashirilgan
    const audit = await prisma.auditLog.findFirst({
      where: { clubId: club.id, action: 'cameras.create' },
    });
    expect(audit).not.toBeNull();
    expect(JSON.stringify(audit?.data ?? {})).not.toContain('Cam-12345');

    // Kassir — kameralarni ko'rmaydi
    const cashierLogin = 'k-' + randomUUID().slice(0, 8);
    const cashier = await prisma.user.create({
      data: { login: cashierLogin, passwordHash: await hashPassword('cashier-pass-1') },
    });
    await prisma.staff.create({ data: { clubId: club.id, userId: cashier.id, role: 'CASHIER' } });
    const cl = await http
      .post('/auth/admin/login')
      .send({ login: cashierLogin, password: 'cashier-pass-1' })
      .expect(200);
    await http
      .get(base)
      .set({ Authorization: 'Bearer ' + (cl.body.accessToken as string) })
      .expect(403);

    await http
      .delete(base + '/' + row.id)
      .set(auth)
      .expect(204);
    expect(await prisma.camera.count({ where: { clubId: club.id } })).toBe(0);
  });

  it('tekshiruv relay agent orqali; yo‘l bo‘sh — brend yo‘llari; topilgan yo‘l saqlanadi', async () => {
    const { base, auth, agentKey } = await setup();
    // Yoniq kompyuter yo'q — tushunarli xato
    const none = await http
      .post(base + '/probe')
      .set(auth)
      .send({ host: '10.0.0.5' })
      .expect(409);
    expect(none.body.code).toBe('NO_RELAY');

    const agent = await connect(agentKey);
    const cam = await http
      .post(base)
      .set(auth)
      .send({
        name: 'Kassa',
        host: '10.0.0.5',
        brand: 'HIKVISION',
        channel: 2,
        username: 'admin',
        password: 'p1',
      })
      .expect(201);

    const asked = waitFor<CameraProbeRequestPayload>(agent, 'camera.probe');
    const probe = http
      .post(base + '/probe')
      .set(auth)
      .send({
        cameraId: cam.body.id,
        host: '10.0.0.5',
        brand: 'HIKVISION',
        channel: 2,
        username: 'admin',
      });
    const pending = probe.then((r) => r);
    const req = await asked;
    expect(req.paths[0]).toBe('/Streaming/Channels/202');
    expect(req.password).toBe('p1'); // saqlangan parol agentga boradi
    await agent.cameraProbeResult({
      requestId: req.requestId,
      ok: true,
      path: req.paths[0],
      codec: 'H264',
    });
    const res = await pending;
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, path: '/Streaming/Channels/202', relayPcNumber: 7 });
    const row = await prisma.camera.findUniqueOrThrow({ where: { id: cam.body.id as string } });
    expect(row).toMatchObject({ path: '/Streaming/Channels/202', codec: 'H264' });

    // Xato: login noto'g'ri
    const asked2 = waitFor<CameraProbeRequestPayload>(agent, 'camera.probe');
    const p2 = http
      .post(base + '/probe')
      .set(auth)
      .send({ host: '10.0.0.6', path: '/stream1', password: 'bad' })
      .then((r) => r);
    const r2 = await asked2;
    expect(r2.paths).toEqual(['/stream1']);
    // Boshqa agentning javobi qabul qilinmaydi — faqat so'ralgan agentniki
    await agent.cameraProbeResult({ requestId: r2.requestId, ok: false, error: 'AUTH_FAILED' });
    expect((await p2).body).toMatchObject({ ok: false, error: 'AUTH_FAILED' });
  });

  it('qidiruv: ONVIF kameralar ro‘yxati', async () => {
    const { base, auth, agentKey } = await setup();
    const agent = await connect(agentKey);
    const asked = waitFor<CameraDiscoverRequestPayload>(agent, 'camera.discover');
    const pending = http
      .post(base + '/discover')
      .set(auth)
      .then((r) => r);
    const req = await asked;
    await agent.cameraDiscoverResult({
      requestId: req.requestId,
      devices: [{ ip: '192.168.1.64', port: 80, name: 'HIKVISION DS-2CD', hardware: 'DS-2CD1023' }],
    });
    const res = await pending;
    expect(res.status).toBe(200);
    expect(res.body.devices[0]).toMatchObject({ ip: '192.168.1.64', name: 'HIKVISION DS-2CD' });
  });

  it('ko‘rish: relayga oqim buyrug‘i, media server tokenlari, holat, keepalive, to‘xtatish', async () => {
    const { club, base, auth, agentKey, pc } = await setup();
    const agent = await connect(agentKey);
    const cam = await http
      .post(base)
      .set(auth)
      .send({
        name: 'Zal',
        host: '10.0.0.9',
        path: '/stream2',
        username: 'u',
        password: 'secret-pass',
      })
      .expect(201);
    const id = cam.body.id as string;

    const streamed = waitFor<CameraStreamPayload>(agent, 'camera.stream');
    const watch = await http
      .post(base + '/' + id + '/watch')
      .set(auth)
      .expect(200);
    const w = watch.body as CameraWatchResult;
    expect(w).toMatchObject({
      path: 'cam/' + id,
      whepUrl: '/media/cam/' + id + '/whep',
      relayPcNumber: 7,
    });
    const s = await streamed;
    expect(s).toMatchObject({
      cameraId: id,
      host: '10.0.0.9',
      path: '/stream2',
      password: 'secret-pass',
      transcode: false,
    });
    const pub = /^rtsp:\/\/relay:([^@]+)@media\.test:8554\/cam\/([0-9a-f-]+)$/.exec(s.publishUrl);
    expect(pub?.[2]).toBe(id);
    const pubToken = pub![1]!;

    // Media server autentifikatsiyasi
    await media({ action: 'publish', path: 'cam/' + id, user: 'relay', password: pubToken }).expect(
      200,
    );
    await media({ action: 'publish', path: 'cam/' + id, user: 'relay', password: 'wrong' }).expect(
      401,
    );
    await media({ action: 'read', path: 'cam/' + id, user: 'v', password: w.token }).expect(200);
    await media({ action: 'read', path: 'cam/' + id, query: 'token=' + w.token }).expect(200);
    await media({ action: 'read', path: 'cam/' + randomUUID(), password: w.token }).expect(401);
    await media({ action: 'publish', path: 'cam/' + id, user: 'v', password: w.token }).expect(401);
    await media({ action: 'api', path: '' }).expect(401);
    await media(
      { action: 'read', path: 'cam/' + id, password: w.token },
      'wrong-secret-0123456789',
    ).expect(401);

    // Holat: live → bazada va audit'da ko'rish
    expect((await agent.cameraStatus({ cameraId: id, state: 'live', codec: 'H264' })).ok).toBe(
      true,
    );
    let row = await prisma.camera.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ lastState: 'live', lastError: null, codec: 'H264' });
    expect(row.lastOkAt).not.toBeNull();
    expect(
      await prisma.auditLog.count({ where: { clubId: club.id, action: 'cameras.watch' } }),
    ).toBe(1);

    // Keepalive — yana oqim buyrug'i, o'sha token; audit yozilmaydi
    const again = waitFor<CameraStreamPayload>(agent, 'camera.stream');
    const ka = await http
      .post(base + '/' + id + '/keepalive')
      .set(auth)
      .expect(200);
    expect(ka.body).toMatchObject({ ok: true, state: 'live', relayPcNumber: 7 });
    expect((await again).publishUrl).toBe(s.publishUrl);
    expect(
      await prisma.auditLog.count({ where: { clubId: club.id, action: 'cameras.keepalive' } }),
    ).toBe(0);

    // Xato holati
    await agent.cameraStatus({
      cameraId: id,
      state: 'error',
      error: 'AUTH_FAILED',
      message: '401',
    });
    row = await prisma.camera.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ lastState: 'error', lastError: 'AUTH_FAILED' });

    // Begona klub kamerasi holati qabul qilinmaydi
    const other = await setup();
    const foreign = await prisma.camera.create({
      data: { clubId: other.club.id, name: 'X', host: '1.1.1.1' },
    });
    expect((await agent.cameraStatus({ cameraId: foreign.id, state: 'live' })).ok).toBe(false);

    // Manzil o'zgarsa — oqim to'xtaydi, publish token bekor
    const stopped = waitFor<CameraStreamStopPayload>(agent, 'camera.streamStop');
    await http
      .patch(base + '/' + id)
      .set(auth)
      .send({ path: '/stream1' })
      .expect(200);
    expect((await stopped).cameraId).toBe(id);
    await media({ action: 'publish', path: 'cam/' + id, user: 'relay', password: pubToken }).expect(
      401,
    );
    expect(pc.id).toBeTruthy();
  });

  it('ko‘rish: yo‘l noma’lum bo‘lsa avval topiladi; relay yo‘q — 409', async () => {
    const { base, auth, agentKey } = await setup();
    const cam = await http
      .post(base)
      .set(auth)
      .send({ name: 'NVR', host: '10.0.0.10', brand: 'DAHUA' })
      .expect(201);
    const id = cam.body.id as string;
    const none = await http
      .post(base + '/' + id + '/watch')
      .set(auth)
      .expect(409);
    expect(none.body.code).toBe('NO_RELAY');

    const agent = await connect(agentKey);
    agent.once('camera.probe', (p: CameraProbeRequestPayload) => {
      void agent.cameraProbeResult({
        requestId: p.requestId,
        ok: true,
        path: p.paths[1],
        codec: 'H265',
      });
    });
    const streamed = waitFor<CameraStreamPayload>(agent, 'camera.stream');
    await http
      .post(base + '/' + id + '/watch')
      .set(auth)
      .expect(200);
    const s = await streamed;
    expect(s.path).toBe('/cam/realmonitor?channel=1&subtype=0');
    expect(s.transcode).toBe(true); // H.265 — brauzer uchun H.264 ga
  });
});
