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
            {
              name: 'Counter-Strike 1.6',
              exePath: 'D:\\game\\CS\\hl.exe',
              source: 'Yorliq',
              args: '-game cstrike',
            },
            {
              name: 'Chrome',
              exePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
              source: 'Internet',
            },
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

    const games = await prisma.game.findMany({
      where: { clubId: club.id },
      orderBy: { sortOrder: 'asc' },
    });
    expect(games.map((g) => [g.name, g.isActive, g.args, g.groupName, g.sortOrder])).toEqual([
      ['Dota 2', true, null, null, 5],
      ['Ballance', true, null, null, 6],
      ['Counter-Strike 1.6', false, '-game cstrike', null, 7],
      ['Chrome', false, null, 'Internet', 8],
    ]);

    // Qayta skaner — hech narsa qo'shilmaydi
    expect(await importer.importFrom(pc.id, club.id, 5000)).toBe(0);
  });
  it("games/sync: topilmaganlar o'chadi (yuklangan rasmi bilan), yangilari muqova bilan darhol qo'shiladi; kassir — 403", async () => {
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
    const asset = await prisma.clubAsset.create({
      data: {
        clubId: club.id,
        kind: 'GAME_ICON',
        mime: 'image/png',
        size: 1,
        data: new Uint8Array([1]),
      },
    });
    const old = await prisma.game.create({
      data: {
        clubId: club.id,
        name: 'Eski',
        exePath: 'C:\\Old\\old.exe',
        iconUrl: 'asset:' + asset.id,
      },
    });
    const kept = await prisma.game.create({
      data: { clubId: club.id, name: 'Dota 2', exePath: 'C:\\Steam\\dota2.exe', sortOrder: 3 },
    });
    const other = await createClubWithStaff(prisma, 'OWNER');
    const foreign = await prisma.game.create({
      data: { clubId: other.club.id, name: 'Begona', exePath: 'C:\\X\\x.exe' },
    });
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (res.body.accessToken as string) };

    const r = await http
      .post(`/clubs/${club.id}/games/sync`)
      .set(auth)
      .send({
        add: [
          { name: 'Ballance', exePath: 'D:\\Ballance\\Ballance.exe' },
          { name: 'Dota 2', exePath: 'D:\\Dota\\dota2.exe' },
        ],
        updates: [{ id: kept.id, exePath: 'D:\\Dota\\dota2.exe' }],
        removeIds: [old.id, foreign.id],
      })
      .expect(200);
    expect(r.body).toEqual({ added: 1, updated: 1, removed: 1 });

    const games = await prisma.game.findMany({
      where: { clubId: club.id },
      orderBy: { sortOrder: 'asc' },
    });
    expect(games.map((g) => g.name)).toEqual(['Dota 2', 'Ballance']);
    expect(games[0]!.id).toBe(kept.id);
    expect(games[0]!.exePath).toBe('D:\\Dota\\dota2.exe');
    // Muqova javobdan oldin qo'yilgan
    expect(games[1]!.iconUrl).toMatch(/^asset:/);
    expect(games[1]!.isActive).toBe(true);
    expect(await prisma.clubAsset.count({ where: { id: asset.id } })).toBe(0);
    expect(await prisma.game.count({ where: { id: foreign.id } })).toBe(1);

    await http
      .post(`/clubs/${club.id}/games/sync`)
      .set(auth)
      .send({ add: [], removeIds: [] })
      .expect(400);
    const cashier = await createClubWithStaff(prisma, 'CASHIER');
    const c = await http
      .post('/auth/admin/login')
      .send({ login: cashier.login, password: cashier.password })
      .expect(200);
    await http
      .post(`/clubs/${cashier.club.id}/games/sync`)
      .set({ Authorization: 'Bearer ' + (c.body.accessToken as string) })
      .send({ add: [], removeIds: [old.id] })
      .expect(403);
  });

  it("pcs/:pcId/files: agent fayllar ro'yxatini qaytaradi, oflayn PC 409, kassir 403", async () => {
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
    const cashier = await createClubWithStaff(prisma, 'CASHIER');
    const agentKey = 'test-agent-' + randomUUID();
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    const pc = await prisma.pc.create({
      data: { clubId: club.id, zoneId: zone.id, number: 1, agentKeyHash: hashAgentKey(agentKey) },
    });
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (res.body.accessToken as string) };
    const cash = await http
      .post('/auth/admin/login')
      .send({ login: cashier.login, password: cashier.password })
      .expect(200);
    const cashAuth = { Authorization: 'Bearer ' + (cash.body.accessToken as string) };

    const offline = await http
      .post(`/clubs/${club.id}/pcs/${pc.id}/files`)
      .set(auth)
      .send({ path: null })
      .expect(409);
    expect(offline.body.message).toBe('Kompyuter ulanmagan');

    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    await agent.connect();
    agent.on('pc.browseFiles', (p: { requestId: string; path?: string | null }) => {
      void agent.fileList({
        requestId: p.requestId,
        path: 'D:\\game',
        parent: 'D:\\',
        roots: [{ name: 'D:', path: 'D:\\', kind: 'dir' }],
        entries: [
          { name: 'CS', path: 'D:\\game\\CS', kind: 'dir' },
          { name: 'start.bat', path: 'D:\\game\\start.bat', kind: 'file', size: 120 },
        ],
        error: null,
      });
    });

    const r = await http
      .post(`/clubs/${club.id}/pcs/${pc.id}/files`)
      .set(auth)
      .send({ path: 'D:\\game' })
      .expect(200);
    expect(r.body).toEqual({
      path: 'D:\\game',
      parent: 'D:\\',
      roots: [{ name: 'D:', path: 'D:\\', kind: 'dir' }],
      entries: [
        { name: 'CS', path: 'D:\\game\\CS', kind: 'dir' },
        { name: 'start.bat', path: 'D:\\game\\start.bat', kind: 'file', size: 120 },
      ],
      error: null,
    });

    const doorZone = await prisma.zone.create({
      data: { clubId: cashier.club.id, name: 'Z' },
    });
    const door = await prisma.pc.create({
      data: {
        clubId: cashier.club.id,
        zoneId: doorZone.id,
        number: 1,
        agentKeyHash: hashAgentKey('test-agent-' + randomUUID()),
      },
    });
    await http
      .post(`/clubs/${cashier.club.id}/pcs/${door.id}/files`)
      .set(cashAuth)
      .send({ path: null })
      .expect(403);
  });
});
