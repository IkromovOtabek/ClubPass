import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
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

/** 1×1 PNG */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** Eng kichik MP4 boshi: `ftyp` qutisi */
const MP4 = Buffer.concat([
  Buffer.from([0, 0, 0, 0x18]),
  Buffer.from('ftypisom', 'ascii'),
  Buffer.alloc(12),
]);

describe('Kompyuter ekrani bannerlari (e2e)', () => {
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
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    const agentKey = 'test-agent-' + randomUUID();
    await prisma.pc.create({
      data: { clubId: club.id, zoneId: zone.id, number: 1, agentKeyHash: hashAgentKey(agentKey) },
    });
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (res.body.accessToken as string) };
    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    const qr = waitFor(agent, 'qr');
    await agent.connect();
    await qr;
    return { club, auth, agent, base: '/clubs/' + club.id + '/banners' };
  }

  it("o'yin va reklama bannerlari: validatsiya, agent katalogi, tartib, muddat, oraliq", async () => {
    const { club, auth, agent, base } = await setup();
    const game = await prisma.game.create({
      data: {
        clubId: club.id,
        name: 'CS2',
        exePath: 'C:\\cs2.exe',
        iconUrl: 'https://img.uz/cs2.jpg',
      },
    });

    // GAME — o'yinsiz, PROMO — sarlavhasiz, http rasm — 400
    await http.post(base).set(auth).send({ kind: 'GAME' }).expect(400);
    await http.post(base).set(auth).send({ kind: 'PROMO', body: 'x' }).expect(400);
    await http
      .post(base)
      .set(auth)
      .send({ kind: 'PROMO', title: 'X', imageUrl: 'http://img.uz/a.jpg' })
      .expect(400);
    // begona klub o'yini — 404
    const other = await setup();
    const foreignGame = await prisma.game.create({
      data: { clubId: other.club.id, name: 'Dota 2', exePath: 'C:\\dota.exe' },
    });
    await http.post(base).set(auth).send({ kind: 'GAME', gameId: foreignGame.id }).expect(404);

    const updated = waitFor(agent, 'catalog.updated');
    const g = await http.post(base).set(auth).send({ kind: 'GAME', gameId: game.id }).expect(201);
    await updated;
    const p = await http
      .post(base)
      .set(auth)
      .send({ kind: 'PROMO', title: 'Turnir shanba', body: 'Sovrin 1 mln', onLauncher: false })
      .expect(201);
    await http
      .post(base)
      .set(auth)
      .send({ kind: 'PROMO', title: 'Eski aksiya', endsAt: '2020-01-01T00:00:00Z' })
      .expect(201);
    await http
      .post(base)
      .set(auth)
      .send({ kind: 'PROMO', title: "O'chirilgan", isActive: false })
      .expect(201);

    let catalog = await agent.catalog();
    expect(catalog?.bannerIntervalSec).toBe(8);
    expect(catalog?.banners).toEqual([
      expect.objectContaining({
        kind: 'GAME',
        gameId: game.id,
        title: 'CS2',
        imageUrl: 'https://img.uz/cs2.jpg',
        onLauncher: true,
      }),
      expect.objectContaining({ kind: 'PROMO', title: 'Turnir shanba', onLauncher: false }),
    ]);

    // Tartib, oraliq, rasm yuklash
    await http
      .put(base + '/order')
      .set(auth)
      .send({ ids: [p.body.id, g.body.id] })
      .expect(200);
    await http
      .put(base + '/settings')
      .set(auth)
      .send({ intervalSec: 1 })
      .expect(400);
    await http
      .put(base + '/settings')
      .set(auth)
      .send({ intervalSec: 15 })
      .expect(200);
    const img = await http
      .post(base + '/' + g.body.id + '/image')
      .set(auth)
      .attach('file', PNG, 'b.png')
      .expect(201);
    expect(img.body.imageUrl).toMatch(/^asset:/);
    catalog = await agent.catalog();
    expect(catalog?.bannerIntervalSec).toBe(15);
    expect(catalog?.banners?.map((b) => b.title)).toEqual(['Turnir shanba', 'CS2']);
    expect(catalog?.banners?.[1]?.imageUrl).toBe(img.body.imageUrl);

    // Video: faqat MP4, agentga videoUrl; Range bilan qismlab beriladi; null — o'chadi
    await http
      .post(base + '/' + p.body.id + '/video')
      .set(auth)
      .attach('file', PNG, 'v.mp4')
      .expect(400);
    const vid = await http
      .post(base + '/' + p.body.id + '/video')
      .set(auth)
      .attach('file', MP4, 'v.mp4')
      .expect(201);
    expect(vid.body.videoUrl).toMatch(/^asset:/);
    catalog = await agent.catalog();
    expect(catalog?.banners?.[0]?.videoUrl).toBe(vid.body.videoUrl);
    const videoId = (vid.body.videoUrl as string).slice('asset:'.length);
    const part = await http
      .get('/assets/' + videoId)
      .set('Range', 'bytes=4-7')
      .expect(206);
    expect(part.headers['content-range']).toBe(`bytes 4-7/${MP4.length}`);
    expect(part.headers['content-type']).toBe('video/mp4');
    await http
      .get('/assets/' + videoId)
      .set('Range', 'bytes=999-')
      .expect(416);
    await http
      .patch(base + '/' + p.body.id)
      .set(auth)
      .send({ videoUrl: null })
      .expect(200);
    expect(await prisma.clubAsset.count({ where: { id: videoId } })).toBe(0);
    expect((await agent.catalog())?.banners?.[0]?.videoUrl).toBeNull();

    // O'yin o'chirilsa banner agentga bormaydi; GAME → PROMO o'tishda sarlavha shart
    await prisma.game.update({ where: { id: game.id }, data: { isActive: false } });
    expect((await agent.catalog())?.banners?.map((b) => b.title)).toEqual(['Turnir shanba']);
    await http
      .patch(base + '/' + g.body.id)
      .set(auth)
      .send({ kind: 'PROMO' })
      .expect(400);

    // Kassir o'qiydi, yoza olmaydi; begona klub — 404; o'chirishda yuklangan rasm ham o'chadi
    const cashier = await createClubWithStaff(prisma, 'CASHIER');
    await prisma.staff.create({
      data: { clubId: club.id, userId: cashier.user.id, role: 'CASHIER' },
    });
    const ct = await http
      .post('/auth/admin/login')
      .send({ login: cashier.login, password: cashier.password })
      .expect(200);
    const cAuth = { Authorization: 'Bearer ' + (ct.body.accessToken as string) };
    const list = await http.get(base).set(cAuth).expect(200);
    expect(list.body.items).toHaveLength(4);
    expect(list.body.intervalSec).toBe(15);
    await http.post(base).set(cAuth).send({ kind: 'PROMO', title: 'X' }).expect(403);
    await http
      .delete(other.base + '/' + g.body.id)
      .set(other.auth)
      .expect(404);
    await http
      .delete(base + '/' + g.body.id)
      .set(auth)
      .expect(204);
    const assetId = (img.body.imageUrl as string).slice('asset:'.length);
    expect(await prisma.clubAsset.count({ where: { id: assetId } })).toBe(0);

    // Audit yozildi
    const audit = await prisma.auditLog.findMany({
      where: { clubId: club.id },
      select: { action: true },
    });
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(['banners.create', 'banners.remove']),
    );
  });
});
