import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  DEFAULT_PC_SECURITY,
  PC_SECURITY_PRESETS,
  type AgentConfigPayload,
} from '@clubpass/shared';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { FakeAgent } from '../scripts/fake-agent.lib';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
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

describe('Kompyuter xavfsizligi siyosati (e2e)', () => {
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

  async function token(login: string, password: string) {
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    return { Authorization: 'Bearer ' + (res.body.accessToken as string) };
  }

  it("standart siyosat, PIN'siz admin akkauntini qulflab bo'lmaydi, o'zgarish agentga boradi", async () => {
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
    const owner = await token(login, password);
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    const agentKey = 'test-agent-' + randomUUID();
    await prisma.pc.create({
      data: { clubId: club.id, zoneId: zone.id, number: 1, agentKeyHash: hashAgentKey(agentKey) },
    });
    const base = '/clubs/' + club.id;

    const got = await http.get(base).set(owner).expect(200);
    expect(got.body.pcSecurity).toEqual(DEFAULT_PC_SECURITY);

    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    const ready = await agent.connect();
    expect(ready.config.pcSecurity).toEqual(DEFAULT_PC_SECURITY);

    const strict = {
      ...PC_SECURITY_PRESETS.STRICT,
      allowedApps: ['Discord.exe', 'discord', 'chrome'],
    };
    await http.patch(base).set(owner).send({ pcSecurity: strict }).expect(400);
    await http
      .patch(base)
      .set(owner)
      .send({ pcSecurity: { ...strict, allowedApps: ['C:/x/cmd.exe'] }, agentPin: '1234' })
      .expect(400);

    // PIN bilan birga — ruxsat; nomlar normallashadi va takrorlar olib tashlanadi
    const cfg = waitFor<AgentConfigPayload>(agent, 'config');
    const saved = await http
      .patch(base)
      .set(owner)
      .send({ pcSecurity: strict, agentPin: '1234' })
      .expect(200);
    expect(saved.body.pcSecurity.allowedApps).toEqual(['discord', 'chrome']);
    expect((await cfg).pcSecurity).toEqual({
      ...PC_SECURITY_PRESETS.STRICT,
      allowedApps: ['discord', 'chrome'],
    });

    // Boshqa maydon o'zgarsa — siyosat yuborilmaydi (agent oldingisini saqlaydi)
    const cfg2 = waitFor<AgentConfigPayload>(agent, 'config');
    await http.patch(base).set(owner).send({ pcBackground: 'aurora' }).expect(200);
    expect((await cfg2).pcSecurity).toBeUndefined();

    // Faqat egasi o'zgartiradi
    const adminLogin = 'admin-' + randomUUID().slice(0, 6);
    await http
      .post(base + '/staff')
      .set(owner)
      .send({ login: adminLogin, password: 'admin-pass-1', firstName: 'A', role: 'ADMIN' })
      .expect(201);
    const admin = await token(adminLogin, 'admin-pass-1');
    await http
      .patch(base)
      .set(admin)
      .send({ pcSecurity: { ...PC_SECURITY_PRESETS.OFF, allowedApps: [] } })
      .expect(403);

    // Audit: o'zgarish shubhali yozuv sifatida (clubs.update)
    const audit = await http
      .get(base + '/audit?action=clubs.update')
      .set(owner)
      .expect(200);
    expect(audit.body.length).toBeGreaterThanOrEqual(2);
  });
});
