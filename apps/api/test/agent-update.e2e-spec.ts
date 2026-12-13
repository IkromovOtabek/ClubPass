import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { dirname } from 'node:path';
import request from 'supertest';
import type { PcAgentUpdatePayload } from '@clubpass/shared';
import { FakeAgent } from '../scripts/fake-agent.lib';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { hashAgentKey } from '../src/realtime/agent-key';
import { setupApp } from '../src/setup-app';
import { createClubWithStaff } from './factories';

// ConfigModule env'ni import paytida o'qiydi (dev .env'dagi qiymat ustun) — fayl importdan oldin
const AGENT_FILE = vi.hoisted(() => {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const fs = require('node:fs') as typeof import('node:fs');
  const os = require('node:os') as typeof import('node:os');
  const path = require('node:path') as typeof import('node:path');
  /* eslint-enable @typescript-eslint/no-require-imports */
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cp-agent-')), 'agent.zip');
  fs.writeFileSync(file, 'PK-fake-agent-zip-' + Date.now());
  fs.writeFileSync(file + '.json', JSON.stringify({ version: '0.2.0' }));
  fs.writeFileSync(path.join(path.dirname(file), 'ClubPass-ulash.exe'), 'MZ-fake-connector');
  process.env.AGENT_DOWNLOAD_FILE = file;
  return file;
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Agentni masofadan yangilash (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let serverUrl: string;
  let http: ReturnType<typeof request>;
  const agents: FakeAgent[] = [];
  const zip = readFileSync(AGENT_FILE);
  const sha256 = createHash('sha256').update(zip).digest('hex');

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

  afterAll(async () => {
    for (const a of agents) a.disconnect();
    await app?.close();
    rmSync(dirname(AGENT_FILE), { recursive: true, force: true });
  });

  async function login(role: 'OWNER' | 'ADMIN') {
    const staff = await createClubWithStaff(prisma, role);
    const res = await http
      .post('/auth/admin/login')
      .send({ login: staff.login, password: staff.password })
      .expect(200);
    return {
      club: staff.club,
      auth: { Authorization: 'Bearer ' + (res.body.accessToken as string) },
    };
  }

  async function addPc(
    clubId: string,
    zoneId: string,
    number: number,
    agentVersion: string | null,
  ) {
    const key = 'test-agent-' + randomUUID();
    const pc = await prisma.pc.create({
      data: { clubId, zoneId, number, agentKeyHash: hashAgentKey(key), agentVersion },
    });
    return { pc, key };
  }

  function connect(key: string) {
    const agent = new FakeAgent({ serverUrl, agentKey: key, timers: false });
    agents.push(agent);
    const got: PcAgentUpdatePayload[] = [];
    agent.on('pc.agentUpdate', (p: PcAgentUpdatePayload) => got.push(p));
    return { agent, got };
  }

  it('ulash exe shabloni: mavjudligi va ochiq yuklab olish', async () => {
    const info = await http.get('/app/agent').expect(200);
    expect(info.body.data ?? info.body).toMatchObject({ available: true, connectorAvailable: true });
    const res = await http.get('/app/agent/connector').responseType('blob').expect(200);
    expect(res.headers['content-disposition']).toContain('ClubPass-ulash.exe');
    expect(Buffer.from(res.body as Buffer).toString()).toBe('MZ-fake-connector');
  });

  it("eskirgan onlayn PC'ga darhol, oflaynga ulanganda yuboradi; yangisi tegilmaydi; holat ko'rinadi", async () => {
    const { club, auth } = await login('OWNER');
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    const old = await addPc(club.id, zone.id, 1, '0.1.4');
    const fresh = await addPc(club.id, zone.id, 2, '0.2.0');
    const offline = await addPc(club.id, zone.id, 3, '0.1.3');

    const a1 = connect(old.key);
    const a2 = connect(fresh.key);
    await a1.agent.connect();
    await a2.agent.connect();

    const res = await http.post(`/clubs/${club.id}/agent-update`).set(auth).send({}).expect(200);
    expect(res.body).toEqual({ sent: 1, queued: 1 });
    await wait(200);
    expect(a1.got).toEqual([{ version: '0.2.0', sha256 }]);
    expect(a2.got).toEqual([]);

    // Oflayn PC ulanib agent.info yuborganda buyruq oladi
    const a3 = connect(offline.key);
    await a3.agent.connect();
    await a3.agent.info({ hostname: 'PC3', agentVersion: '0.1.3' } as never);
    await wait(200);
    expect(a3.got).toEqual([{ version: '0.2.0', sha256 }]);

    expect(
      (await a1.agent.updateStatus({ version: '0.2.0', state: 'FAILED', error: 'Xesh mos emas' }))
        .ok,
    ).toBe(true);
    const view = await http.get(`/clubs/${club.id}/agent-update`).set(auth).expect(200);
    expect(view.body.latest).toEqual({ version: '0.2.0', sizeBytes: zip.length });
    expect(view.body.rolloutVersion).toBe('0.2.0');
    const byNum = Object.fromEntries(
      (
        view.body.pcs as { number: number; outdated: boolean; online: boolean; update: unknown }[]
      ).map((p) => [p.number, p]),
    );
    expect(byNum[1]).toMatchObject({
      outdated: true,
      online: true,
      update: { state: 'FAILED', error: 'Xesh mos emas' },
    });
    expect(byNum[2]).toMatchObject({ outdated: false, update: null });
  });

  it("faqat egasi boshlaydi; ADMIN ko'radi; boshqa klub PC'si ta'sirlanmaydi", async () => {
    const admin = await login('ADMIN');
    await http.get(`/clubs/${admin.club.id}/agent-update`).set(admin.auth).expect(200);
    await http.post(`/clubs/${admin.club.id}/agent-update`).set(admin.auth).send({}).expect(403);

    const owner = await login('OWNER');
    const zone = await prisma.zone.create({ data: { clubId: admin.club.id, name: 'Z' } });
    const other = await addPc(admin.club.id, zone.id, 1, '0.1.0');
    const a = connect(other.key);
    await a.agent.connect();
    const res = await http
      .post(`/clubs/${owner.club.id}/agent-update`)
      .set(owner.auth)
      .send({ pcIds: [other.pc.id] })
      .expect(200);
    expect(res.body).toEqual({ sent: 0, queued: 0 });
    await wait(150);
    expect(a.got).toEqual([]);
  });
});
