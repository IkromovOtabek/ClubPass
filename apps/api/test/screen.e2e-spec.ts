import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  AdminToServerEvent,
  WsNamespace,
  type PcInputPayload,
  type PcScreenStreamPayload,
  type ScreenWatchResult,
} from '@clubpass/shared';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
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

describe('Kompyuter ekranini jonli ko‘rish va boshqarish (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let serverUrl: string;
  let http: ReturnType<typeof request>;
  const agents: FakeAgent[] = [];
  const sockets: Socket[] = [];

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
    for (const s of sockets.splice(0)) s.disconnect();
  });

  afterAll(async () => {
    await app?.close();
  });

  async function loginAs(login: string, password: string) {
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const token = res.body.accessToken as string;
    return { token, auth: { Authorization: 'Bearer ' + token } };
  }

  async function addStaff(clubId: string, role: 'ADMIN' | 'CASHIER') {
    const login = role.toLowerCase() + '-' + randomUUID().slice(0, 8);
    const user = await prisma.user.create({
      data: { login, passwordHash: await hashPassword('staff-pass-1') },
    });
    await prisma.staff.create({ data: { clubId, userId: user.id, role } });
    return loginAs(login, 'staff-pass-1');
  }

  async function setup() {
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    const agentKey = 'test-agent-' + randomUUID();
    const pc = await prisma.pc.create({
      data: { clubId: club.id, zoneId: zone.id, number: 3, agentKeyHash: hashAgentKey(agentKey) },
    });
    const owner = await loginAs(login, password);
    return { club, pc, agentKey, owner, base: `/clubs/${club.id}/pcs/${pc.id}/screen` };
  }

  async function connect(agentKey: string) {
    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    await agent.connect();
    return agent;
  }

  async function adminSocket(token: string) {
    const socket = io(serverUrl + WsNamespace.Admin, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
    });
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });
    return socket;
  }

  const input = (socket: Socket, pcId: string) =>
    socket.emitWithAck(AdminToServerEvent.ScreenInput, {
      pcId,
      events: [
        { t: 'move', x: 0.5, y: 0.25 },
        { t: 'down', x: 0.5, y: 0.25, b: 0 },
        { t: 'key', code: 'KeyA', down: true },
      ],
    }) as Promise<{ ok: boolean }>;

  const media = (body: Record<string, unknown>) =>
    http.post('/media/auth').query({ secret: TEST_MEDIA_SECRET }).send(body);

  it('eski agentga oqim boshlamaydi, yangilangan agentga ruxsat beradi', async () => {
    const { pc, agentKey, owner, base } = await setup();
    const agent = await connect(agentKey);
    const watch = () =>
      http
        .post(base + '/watch')
        .set(owner.auth)
        .send({ reason: 'versiya tekshiruvi' });
    const started = vi.fn();
    agent.on('pc.screenStream', started);
    for (const agentVersion of ['0.1.4', '0.1.6']) {
      await prisma.pc.update({ where: { id: pc.id }, data: { agentVersion } });
      const res = await watch().expect(422);
      expect(res.body).toMatchObject({
        code: 'SCREEN_AGENT_OUTDATED',
        message: expect.stringContaining('0.1.7'),
      });
    }
    expect(started).not.toHaveBeenCalled();
    await prisma.pc.update({ where: { id: pc.id }, data: { agentVersion: '0.1.7' } });
    const stream = waitFor(agent, 'pc.screenStream');
    await watch().expect(200);
    await stream;
    expect(started).toHaveBeenCalledTimes(1);
  });

  it('ko‘rish → oqim buyrug‘i, media tokenlari, audit; boshqaruvsiz kiritish o‘tmaydi', async () => {
    const { club, pc, agentKey, owner, base } = await setup();
    // Agent ulanmagan — 409
    await http
      .post(base + '/watch')
      .set(owner.auth)
      .send({ reason: 'tekshiruv' })
      .expect(409);
    // Sababsiz — 400
    await http
      .post(base + '/watch')
      .set(owner.auth)
      .send({})
      .expect(400);

    const agent = await connect(agentKey);
    const stream = waitFor<PcScreenStreamPayload>(agent, 'pc.screenStream');
    const res = await http
      .post(base + '/watch')
      .set(owner.auth)
      .send({ reason: 'mijoz shikoyati' })
      .expect(200);
    const watch = res.body as ScreenWatchResult;
    expect(watch).toMatchObject({ path: 'scr/' + pc.id, control: false });
    const p = await stream;
    expect(p.control).toBe(false);
    const pub = new URL(p.publishUrl);
    expect(pub.pathname).toBe('/scr/' + pc.id);

    // MediaMTX: publish — agent tokeni bilan, read — panel tokeni bilan
    const path = 'scr/' + pc.id;
    await media({ action: 'publish', path, user: pub.username, password: pub.password }).expect(
      200,
    );
    await media({ action: 'publish', path, user: 'relay', password: 'xato' }).expect(401);
    await media({ action: 'read', path, token: watch.token }).expect(200);
    await media({ action: 'read', path: 'scr/' + randomUUID(), token: watch.token }).expect(401);
    // Ekran tokeni kamera yo'liga yaramaydi
    await media({ action: 'read', path: 'cam/' + pc.id, token: watch.token }).expect(401);

    // Audit — shubhali, sabab bilan
    const audit = await prisma.auditLog.findFirst({
      where: { clubId: club.id, action: 'screen.watch' },
    });
    expect(audit?.reason).toBe('mijoz shikoyati');

    // Faqat ko'rish rejimida kiritish agentga bormaydi
    const ws = await adminSocket(owner.token);
    expect(await input(ws, pc.id)).toEqual({ ok: false });

    // To'xtatish
    const stop = waitFor(agent, 'pc.screenStop');
    await http
      .post(base + '/stop')
      .set(owner.auth)
      .send({})
      .expect(200);
    await stop;
    await media({ action: 'publish', path, user: pub.username, password: pub.password }).expect(
      401,
    );
  });

  it('boshqaruv: faqat ijara egasi, ikkinchi xodim 409, kassir 403', async () => {
    const { club, pc, agentKey, owner, base } = await setup();
    const agent = await connect(agentKey);
    const stream = waitFor<PcScreenStreamPayload>(agent, 'pc.screenStream');
    await http
      .post(base + '/watch')
      .set(owner.auth)
      .send({ control: true, reason: 'sozlash' })
      .expect(200);
    expect((await stream).control).toBe(true);

    const ws = await adminSocket(owner.token);
    const got = waitFor<PcInputPayload>(agent, 'pc.input');
    expect(await input(ws, pc.id)).toEqual({ ok: true });
    expect((await got).events).toHaveLength(3);

    // Noto'g'ri hodisa — rad
    expect(
      await ws.emitWithAck(AdminToServerEvent.ScreenInput, {
        pcId: pc.id,
        events: [{ t: 'key', code: 'Key A;', down: true }],
      }),
    ).toEqual({ ok: false });

    // Boshqa administrator boshqarolmaydi, lekin ko'ra oladi; WS kiritishi o'tmaydi
    const admin = await addStaff(club.id, 'ADMIN');
    await http
      .post(base + '/watch')
      .set(admin.auth)
      .send({ control: true, reason: 'sozlash' })
      .expect(409);
    await http
      .post(base + '/watch')
      .set(admin.auth)
      .send({ reason: 'ko‘rish' })
      .expect(200);
    const ws2 = await adminSocket(admin.token);
    expect(await input(ws2, pc.id)).toEqual({ ok: false });
    // Keepalive boshqaruvni egasiz bermaydi
    const ka = await http
      .post(base + '/keepalive')
      .set(admin.auth)
      .send({ control: true })
      .expect(200);
    expect(ka.body).toEqual({ ok: true, control: false });

    // Egasi to'xtatgach boshqasi oladi
    await http
      .post(base + '/stop')
      .set(owner.auth)
      .send({})
      .expect(200);
    await http
      .post(base + '/watch')
      .set(admin.auth)
      .send({ control: true, reason: 'sozlash' })
      .expect(200);
    expect(await input(ws2, pc.id)).toEqual({ ok: true });

    // Kassir — ruxsat yo'q
    const cashier = await addStaff(club.id, 'CASHIER');
    await http
      .post(base + '/watch')
      .set(cashier.auth)
      .send({ reason: 'ko‘rish' })
      .expect(403);
  });

  it('boshqa klub kompyuteri — 404', async () => {
    const a = await setup();
    const b = await setup();
    await http
      .post(`/clubs/${a.club.id}/pcs/${b.pc.id}/screen/watch`)
      .set(a.owner.auth)
      .send({ reason: 'tekshiruv' })
      .expect(404);
  });
});
