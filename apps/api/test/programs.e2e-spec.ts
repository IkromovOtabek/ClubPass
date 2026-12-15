import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { SessionStatus } from '@prisma/client';
import type {
  AgentConfigPayload,
  PcKillProcessPayload,
  PcScreenshotPayload,
} from '@clubpass/shared';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import type Redis from 'ioredis';
import { FakeAgent } from '../scripts/fake-agent.lib';
import { AppModule } from '../src/app.module';
import { REDIS } from '../src/infra/infra.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { ScreenshotService } from '../src/programs/screenshot.service';
import { hashAgentKey } from '../src/realtime/agent-key';
import { setupApp } from '../src/setup-app';
import { createClubWithStaff } from './factories';

function waitFor<T = unknown>(agent: FakeAgent, event: string, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(event + ' kutildi, kelmadi')), timeoutMs);
    agent.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

describe('Dasturlar: taqiqlash, jonli ro‘yxat, yopish, statistika (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: Redis;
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
    redis = app.get(REDIS);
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

  it('taqiqlangan dasturlar agentga boradi; hisobot faqat sessiyada daqiqa qo‘shadi; yopish buyrug‘i', async () => {
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    await prisma.tariff.create({ data: { zoneId: zone.id, name: 'Kun', pricePerHour: 6_000n } });
    const agentKey = 'test-agent-' + randomUUID();
    const pc = await prisma.pc.create({
      data: { clubId: club.id, zoneId: zone.id, number: 1, agentKeyHash: hashAgentKey(agentKey) },
    });
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (res.body.accessToken as string) };
    const base = '/clubs/' + club.id;

    // Ulanishdan oldin qo'shilgan — ready config'da keladi
    await http
      .post(base + '/blocked-apps')
      .set(auth)
      .send({ exe: 'C:/Tools/CheatEngine.EXE' })
      .expect(400);
    const added = await http
      .post(base + '/blocked-apps')
      .set(auth)
      .send({ exe: 'CheatEngine.exe', note: 'Chit' })
      .expect(201);
    expect(added.body.exe).toBe('cheatengine');

    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    const qr = waitFor(agent, 'qr');
    const ready = await agent.connect();
    await qr;
    expect(ready.config.blockedApps).toEqual(['cheatengine']);

    // Qo'shilganda/o'chirilganda — agent.config
    let cfg = waitFor<AgentConfigPayload>(agent, 'config');
    const tor = await http
      .post(base + '/blocked-apps')
      .set(auth)
      .send({ exe: 'tor' })
      .expect(201);
    expect((await cfg).blockedApps).toEqual(['cheatengine', 'tor']);
    cfg = waitFor<AgentConfigPayload>(agent, 'config');
    await http
      .delete(base + '/blocked-apps/' + tor.body.id)
      .set(auth)
      .expect(204);
    expect((await cfg).blockedApps).toEqual(['cheatengine']);

    // Sessiyasiz hisobot: jonli ro'yxat bor, statistika yo'q
    expect(await agent.appUsage(['CS2.exe', 'steam'])).toEqual({ ok: true });
    const live = await http
      .get(base + '/pcs/' + pc.id + '/apps')
      .set(auth)
      .expect(200);
    expect(live.body).toMatchObject({ apps: ['cs2', 'steam'], online: true });
    expect(await prisma.appUsageDaily.count({ where: { pcId: pc.id } })).toBe(0);

    // Sessiya: har hisobot (≥ 50 s oraliq) — 1 daqiqa
    await http
      .post(base + '/shifts')
      .set(auth)
      .send({ openingCash: '0' })
      .expect(201);
    const unlocked = waitFor(agent, 'unlocked');
    await http
      .post(base + '/pcs/' + pc.id + '/cash-session')
      .set(auth)
      .send({})
      .expect(201);
    await unlocked;
    await redis.del('pc:apps:tick:' + pc.id);
    await agent.appUsage(['cs2', 'steam']);
    await agent.appUsage(['cs2', 'steam']); // 50 s ichida — hisobga olinmaydi
    await redis.del('pc:apps:tick:' + pc.id);
    await agent.appUsage(['cs2']);
    const rows = await prisma.appUsageDaily.findMany({
      where: { pcId: pc.id },
      orderBy: { exe: 'asc' },
    });
    expect(rows.map((r) => [r.exe, r.minutes])).toEqual([
      ['cs2', 2],
      ['steam', 1],
    ]);

    const today = rows[0]!.day.toISOString().slice(0, 10);
    const top = await http
      .get(base + '/reports/apps?from=' + today + '&to=' + today)
      .set(auth)
      .expect(200);
    expect(top.body).toEqual([
      { exe: 'cs2', minutes: 2, pcs: 1 },
      { exe: 'steam', minutes: 1, pcs: 1 },
    ]);

    // Jarayonni yopish buyrug'i
    const kill = waitFor<PcKillProcessPayload>(agent, 'pc.killProcess');
    const sent = await http
      .post(base + '/pcs/' + pc.id + '/kill-process')
      .set(auth)
      .send({ exe: 'CS2.exe' })
      .expect(200);
    expect(sent.body).toEqual({ sent: true });
    expect(await kill).toEqual({ exe: 'cs2' });

    // Ekran rasmi: agent javob beradi → admin data URL oladi
    agent.once('pc.screenshot', (p: PcScreenshotPayload) => {
      void agent.screenshot({
        requestId: p.requestId,
        image: 'AAAA',
        width: 1280,
        height: 720,
        error: null,
        method: 'gdi',
        note: '0x887A0026',
      }); // .NET null'larni ham yuboradi
    });
    const shot = await http
      .post(base + '/pcs/' + pc.id + '/screenshot')
      .set(auth)
      .expect(200);
    expect(shot.body).toMatchObject({
      image: 'data:image/jpeg;base64,AAAA',
      width: 1280,
      height: 720,
      method: 'gdi',
      note: '0x887A0026',
    });
    // Agent xato qaytarsa — 502 sabab bilan
    agent.once('pc.screenshot', (p: PcScreenshotPayload) => {
      void agent.screenshot({ requestId: p.requestId, error: 'Shell ulanmagan' });
    });
    const failed = await http
      .post(base + '/pcs/' + pc.id + '/screenshot')
      .set(auth)
      .expect(502);
    expect(failed.body.message).toBe('Shell ulanmagan');
    // Begona requestId qabul qilinmaydi; javob kelmasa — 504
    expect(await agent.screenshot({ requestId: randomUUID(), image: 'AAAA' })).toEqual({
      ok: false,
    });
    await expect(app.get(ScreenshotService).take(pc.id, 100)).rejects.toThrow(
      'Kompyuter javob bermadi',
    );
    // Ulanmagan PC — 409
    agent.disconnect();
    await new Promise((r) => setTimeout(r, 200));
    await http
      .post(base + '/pcs/' + pc.id + '/screenshot')
      .set(auth)
      .expect(409);
    expect(
      await prisma.auditLog.count({ where: { clubId: club.id, action: 'programs.screenshot' } }),
    ).toBe(1);
  });
});
