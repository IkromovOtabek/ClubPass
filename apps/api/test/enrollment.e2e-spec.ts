import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { AgentEnrollState, DeviceInfo, LanScanRequestPayload } from '@clubpass/shared';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { FakeAgent } from '../scripts/fake-agent.lib';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { hashAgentKey } from '../src/realtime/agent-key';
import { setupApp } from '../src/setup-app';
import { createClubWithStaff } from './factories';

const info = (over: Partial<DeviceInfo> = {}): DeviceInfo => ({
  hostname: 'DESKTOP-' + randomBytes(3).toString('hex').toUpperCase(),
  macAddress: [0x02, ...randomBytes(5)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(':')
    .toUpperCase(),
  localIp: '192.168.1.' + (10 + Math.floor(Math.random() * 200)),
  connectionType: 'ETHERNET',
  linkSpeedMbps: 1000,
  osVersion: 'Windows 11 Pro 23H2',
  cpu: 'Intel Core i5-12400F',
  ramGb: 16,
  gpu: 'NVIDIA GeForce RTX 3060',
  diskGb: 476.9,
  agentVersion: '1.0.0',
  ...over,
});

const device = () => ({
  deviceId: randomUUID(),
  deviceSecret: randomBytes(32).toString('base64url'),
});

describe('Kompyuterni ulash: token, ekrandagi kod, LAN skaneri (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let serverUrl: string;
  let http: ReturnType<typeof request>;
  const agents: FakeAgent[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      // Throttle alohida tekshirilmaydi: bitta IP'dan ko'p so'rov yuboriladi
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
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

  async function setup(role: 'OWNER' | 'ADMIN' | 'CASHIER' = 'OWNER') {
    const { club, login, password } = await createClubWithStaff(prisma, role);
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (res.body.accessToken as string) };
    return { club, zone, auth, base: '/clubs/' + club.id };
  }

  async function token(base: string, auth: Record<string, string>) {
    const res = await http
      .post(base + '/enroll-tokens')
      .set(auth)
      .send({})
      .expect(201);
    expect(res.body.token).toMatch(/^cpe_/);
    return res.body.token as string;
  }

  const enroll = (body: object) => http.post('/agent/enroll').send(body);
  const status = (d: ReturnType<typeof device>) => http.post('/agent/enroll/status').send(d);

  it("token bilan: agent o'zini tanitadi → admin tasdiqlaydi → kalit bir marta beriladi → ulanadi", async () => {
    const { club, zone, auth, base } = await setup();
    const t = await token(base, auth);
    const d = device();
    const i = info();

    const first = await enroll({ ...d, enrollToken: t, info: i }).expect(200);
    const st = first.body as AgentEnrollState;
    expect(st).toMatchObject({
      status: 'PENDING',
      clubName: club.name,
      claimCode: null,
      agentKey: null,
    });

    // Admin ro'yxatida: test so'rovlari bir IP'dan — "admin bilan bir tarmoqda"
    const list = await http
      .get(base + '/enrollments')
      .set(auth)
      .expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({
      status: 'PENDING',
      hostname: i.hostname,
      macAddress: i.macAddress,
      connectionType: 'ETHERNET',
      network: 'ADMIN',
    });
    expect(list.body[0]).not.toHaveProperty('secretHash');
    expect(
      (await prisma.pcEnrollToken.findFirstOrThrow({ where: { clubId: club.id } })).usedCount,
    ).toBe(1);

    const appr = await http
      .post(base + '/enrollments/' + st.enrollmentId + '/approve')
      .set(auth)
      .send({ zoneId: zone.id })
      .expect(201);
    expect(appr.body.number).toBe(1);

    const got = (await status(d).expect(200)).body as AgentEnrollState;
    expect(got).toMatchObject({ status: 'APPROVED', pcNumber: 1, pcId: appr.body.pcId });
    expect(got.agentKey).toMatch(/^cpa_/);
    // Kalit ikkinchi marta berilmaydi
    expect((await status(d).expect(200)).body.agentKey).toBeNull();

    const pc = await prisma.pc.findUniqueOrThrow({ where: { id: appr.body.pcId } });
    expect(pc).toMatchObject({
      hostname: i.hostname,
      macAddress: i.macAddress,
      connectionType: 'ETHERNET',
      agentKeyHash: hashAgentKey(got.agentKey!),
    });
    expect(pc.hardware).toMatchObject({ cpu: i.cpu, gpu: i.gpu, ramGb: 16 });

    // Kalit bilan ulanadi va agent.info yuboradi; videokarta almashsa belgilanadi
    const agent = new FakeAgent({ serverUrl, agentKey: got.agentKey!, timers: false });
    agents.push(agent);
    await agent.connect();
    expect(await agent.info({ ...i, gpu: 'NVIDIA GeForce RTX 3060' })).toEqual({ ok: true });
    expect(
      (await prisma.pc.findUniqueOrThrow({ where: { id: pc.id } })).hardwareChangedAt,
    ).toBeNull();
    expect(await agent.info({ ...i, gpu: 'NVIDIA GeForce GTX 1050' })).toEqual({ ok: true });
    const changed = await prisma.pc.findUniqueOrThrow({ where: { id: pc.id } });
    expect(changed.hardwareChangedAt).not.toBeNull();
    expect(changed.publicIp).toBe('127.0.0.1');

    const pcs = await http
      .get(base + '/pcs')
      .set(auth)
      .expect(200);
    expect(pcs.body[0]).toMatchObject({ hostname: i.hostname, hasAgent: true });
    expect(pcs.body[0].hardwareChangedAt).not.toBeNull();
    await http
      .post(base + '/pcs/' + pc.id + '/hardware-ack')
      .set(auth)
      .expect(204);
    expect(
      (await prisma.pc.findUniqueOrThrow({ where: { id: pc.id } })).hardwareChangedAt,
    ).toBeNull();
  });

  it("tokensiz: ekranda kod → admin kodni kiritadi → rad etadi; token bilan qayta o'rnatilsa navbatga tushadi", async () => {
    const { zone, auth, base } = await setup();
    const d = device();
    const st = (await enroll({ ...d, info: info() }).expect(200)).body as AgentEnrollState;
    expect(st.status).toBe('UNCLAIMED');
    expect(st.claimCode).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(st.clubName).toBeNull();

    await http
      .post(base + '/enrollments/claim')
      .set(auth)
      .send({ code: 'ZZZZ2222' })
      .expect(410);
    const claimed = await http
      .post(base + '/enrollments/claim')
      .set(auth)
      .send({ code: st.claimCode!.toLowerCase() })
      .expect(201);
    expect(claimed.body.status).toBe('PENDING');
    // Kod bir martalik
    await http
      .post(base + '/enrollments/claim')
      .set(auth)
      .send({ code: st.claimCode })
      .expect(410);
    expect((await status(d).expect(200)).body).toMatchObject({
      status: 'PENDING',
      claimCode: null,
    });

    await http
      .post(base + '/enrollments/' + st.enrollmentId + '/reject')
      .set(auth)
      .expect(204);
    expect((await status(d).expect(200)).body.status).toBe('REJECTED');
    await http
      .post(base + '/enrollments/' + st.enrollmentId + '/approve')
      .set(auth)
      .send({ zoneId: zone.id })
      .expect(409);

    const t = await token(base, auth);
    expect((await enroll({ ...d, enrollToken: t, info: info() }).expect(200)).body.status).toBe(
      'PENDING',
    );
  });

  it("muddati o'tgan kod: status so'ralganda yangi kod beriladi", async () => {
    const d = device();
    const st = (await enroll({ ...d, info: info() }).expect(200)).body as AgentEnrollState;
    await prisma.pcEnrollment.update({
      where: { id: st.enrollmentId },
      data: { claimExpiresAt: new Date(Date.now() - 1000) },
    });
    const next = (await status(d).expect(200)).body as AgentEnrollState;
    expect(next.status).toBe('UNCLAIMED');
    expect(next.claimCode).not.toBe(st.claimCode);
    expect(new Date(next.claimExpiresAt!).getTime()).toBeGreaterThan(Date.now());
  });

  it("himoya: noto'g'ri/bekor token, boshqa sir, boshqa klub, kassir", async () => {
    const { zone, auth, base } = await setup();
    const other = await setup();

    await enroll({ ...device(), enrollToken: 'cpe_notvalid', info: info() }).expect(403);
    const t = await token(base, auth);
    const tokens = await http
      .get(base + '/enroll-tokens')
      .set(auth)
      .expect(200);
    expect(tokens.body).toHaveLength(1);
    expect(tokens.body[0]).not.toHaveProperty('tokenHash');
    await http
      .delete(base + '/enroll-tokens/' + tokens.body[0].id)
      .set(auth)
      .expect(204);
    await enroll({ ...device(), enrollToken: t, info: info() }).expect(403);

    const t2 = await token(base, auth);
    await prisma.pcEnrollToken.updateMany({
      where: { tokenPrefix: t2.slice(0, 10) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await enroll({ ...device(), enrollToken: t2, info: info() }).expect(403);

    const d = device();
    const t3 = await token(base, auth);
    const st = (await enroll({ ...d, enrollToken: t3, info: info() }).expect(200))
      .body as AgentEnrollState;
    await enroll({
      deviceId: d.deviceId,
      deviceSecret: randomBytes(32).toString('base64url'),
      info: info(),
    }).expect(409);
    await status({
      deviceId: d.deviceId,
      deviceSecret: randomBytes(32).toString('base64url'),
    }).expect(404);

    // Boshqa klub admini bu so'rovni ko'rmaydi va tasdiqlay olmaydi
    expect(
      (
        await http
          .get(other.base + '/enrollments')
          .set(other.auth)
          .expect(200)
      ).body,
    ).toHaveLength(0);
    await http
      .post(other.base + '/enrollments/' + st.enrollmentId + '/approve')
      .set(other.auth)
      .send({ zoneId: other.zone.id })
      .expect(404);
    // Boshqa klub zonasi bilan ham bo'lmaydi
    await http
      .post(base + '/enrollments/' + st.enrollmentId + '/approve')
      .set(auth)
      .send({ zoneId: other.zone.id })
      .expect(404);

    const cashier = await setup('CASHIER');
    await http
      .post(cashier.base + '/enroll-tokens')
      .set(cashier.auth)
      .send({})
      .expect(403);
    await http
      .get(cashier.base + '/enrollments')
      .set(cashier.auth)
      .expect(403);
    expect(zone.id).toBeTruthy();
  });

  it("hammasini tasdiqlash ketma-ket raqam beradi; mavjud kompyuterga bog'lash raqamni saqlaydi", async () => {
    const { club, zone, auth, base } = await setup();
    await prisma.pc.create({ data: { clubId: club.id, zoneId: zone.id, number: 5 } });
    const legacy = await prisma.pc.create({
      data: { clubId: club.id, zoneId: zone.id, number: 9 },
    });
    const t = await token(base, auth);
    const ds = [device(), device(), device()];
    const states: AgentEnrollState[] = [];
    for (const d of ds)
      states.push((await enroll({ ...d, enrollToken: t, info: info() }).expect(200)).body);

    // Birinchisi mavjud PC #9 ga bog'lanadi
    const bound = await http
      .post(base + '/enrollments/' + states[0]!.enrollmentId + '/approve')
      .set(auth)
      .send({ zoneId: zone.id, pcId: legacy.id })
      .expect(201);
    expect(bound.body).toEqual({ pcId: legacy.id, number: 9 });
    // Band raqam
    await http
      .post(base + '/enrollments/' + states[1]!.enrollmentId + '/approve')
      .set(auth)
      .send({ zoneId: zone.id, number: 5 })
      .expect(409);

    const all = await http
      .post(base + '/enrollments/approve-all')
      .set(auth)
      .send({ zoneId: zone.id })
      .expect(201);
    expect(all.body.approved.map((a: { number: number }) => a.number)).toEqual([10, 11]);
    for (const d of ds) expect((await status(d).expect(200)).body.agentKey).toMatch(/^cpa_/);
  });

  it('LAN skaneri: yoniq agent orqali, natija kompyuterlar bilan solishtiriladi', async () => {
    const { club, zone, auth, base } = await setup();
    await http
      .post(base + '/lan/scan')
      .set(auth)
      .expect(409);

    const agentKey = 'test-agent-' + randomUUID();
    const pc = await prisma.pc.create({
      data: {
        clubId: club.id,
        zoneId: zone.id,
        number: 1,
        agentKeyHash: hashAgentKey(agentKey),
        macAddress: 'AA:BB:CC:00:00:01',
      },
    });
    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    await agent.connect();

    const req = new Promise<LanScanRequestPayload>((resolve) => agent.once('pc.lanScan', resolve));
    const started = await http
      .post(base + '/lan/scan')
      .set(auth)
      .expect(201);
    expect(started.body).toMatchObject({ relayPcId: pc.id, relayPcNumber: 1 });
    const { scanId } = await req;
    expect(scanId).toBe(started.body.scanId);

    // Begona scanId qabul qilinmaydi
    expect(
      await agent.lanScanResult({
        scanId: randomUUID(),
        devices: [{ ip: '192.168.1.9', mac: 'AA:BB:CC:00:00:09' }],
      }),
    ).toEqual({ ok: false });
    expect(
      await agent.lanScanResult({
        scanId,
        subnet: '192.168.1.0/24',
        devices: [
          { ip: '192.168.1.20', mac: 'aa-bb-cc-00-00-02', hostname: 'DESKTOP-B' },
          { ip: '192.168.1.10', mac: 'AA:BB:CC:00:00:01' },
        ],
      }),
    ).toEqual({ ok: true });
    // Bir scanId ikki marta ishlatilmaydi
    expect(await agent.lanScanResult({ scanId, devices: [] })).toEqual({ ok: false });

    const devices = await http
      .get(base + '/lan/devices')
      .set(auth)
      .expect(200);
    expect(devices.body).toMatchObject([
      { ip: '192.168.1.10', mac: 'AA:BB:CC:00:00:01', kind: 'PC', pcNumber: 1 },
      { ip: '192.168.1.20', mac: 'AA:BB:CC:00:00:02', kind: 'UNKNOWN', hostname: 'DESKTOP-B' },
    ]);
    await http
      .delete(base + '/lan/devices')
      .set(auth)
      .expect(204);
    expect(
      (
        await http
          .get(base + '/lan/devices')
          .set(auth)
          .expect(200)
      ).body,
    ).toHaveLength(0);
  });
});
