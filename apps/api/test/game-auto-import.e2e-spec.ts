import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { FakeAgent } from '../scripts/fake-agent.lib';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { GameAutoImportService } from '../src/programs/game-auto-import.service';
import { hashAgentKey } from '../src/realtime/agent-key';
import { setupApp } from '../src/setup-app';
import { createClubWithStaff } from './factories';

describe("O'yinlarni avtomatik topib katalogga qo'shish (e2e)", () => {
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

  afterAll(async () => {
    for (const a of agents) a.disconnect();
    await app?.close();
  });

  it("o'yinlar ko'rinadigan, yorliq/internet dasturlari yashirin qo'shiladi (parametr bilan), borlari takrorlanmaydi; admin skaneri shu javobni kutadi", async () => {
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
    const agentKey = 'test-agent-' + randomUUID();
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    const pc = await prisma.pc.create({
      data: { clubId: club.id, zoneId: zone.id, number: 1, agentKeyHash: hashAgentKey(agentKey) },
    });
    await prisma.game.create({
      data: { clubId: club.id, name: 'Dota 2', exePath: 'C:\\Steam\\dota2.exe', sortOrder: 5 },
    });
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (res.body.accessToken as string) };

    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    await agent.connect();

    let calls = 0;
    agent.on('pc.scanGames', (p: { requestId: string }) => {
      calls++;
      // Javob biroz kechikadi — shu orada admin ham skaner so'raydi
      setTimeout(() => {
        void agent.gamesScanResult({
          requestId: p.requestId,
          games: [
            { name: 'Dota 2', exePath: 'D:\\Dota\\dota2.exe', source: 'Steam' },
            { name: 'Ballance', exePath: 'D:\\Ballance\\Ballance.exe', source: 'Papka' },
            { name: 'Counter-Strike 1.6', exePath: 'D:\\game\\CS\\hl.exe', source: 'Yorliq', args: '-game cstrike' },
            { name: 'Chrome', exePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', source: 'Internet' },
          ],
        });
      }, 300);
    });

    const importer = app.get(GameAutoImportService);
    const [added, manual] = await Promise.all([
      importer.importFrom(pc.id, club.id, 5000),
      http.post(`/clubs/${club.id}/pcs/${pc.id}/scan-games`).set(auth).expect(200),
    ]);
    expect(calls).toBe(1);
    expect(added).toBe(3);
    expect((manual.body.games as unknown[]).length).toBe(4);

    const games = await prisma.game.findMany({ where: { clubId: club.id }, orderBy: { sortOrder: 'asc' } });
    expect(games.map((g) => [g.name, g.isActive, g.args, g.groupName, g.sortOrder])).toEqual([
      ['Dota 2', true, null, null, 5],
      ['Ballance', true, null, null, 6],
      ['Counter-Strike 1.6', false, '-game cstrike', null, 7],
      ['Chrome', false, null, 'Internet', 8],
    ]);

    // Qayta skaner — hech narsa qo'shilmaydi
    expect(await importer.importFrom(pc.id, club.id, 5000)).toBe(0);
  });
});
