import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Jimp, JimpMime } from 'jimp';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { GameIconService } from '../src/catalog/game-icon.service';
import { REDIS } from '../src/infra/infra.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';
import { createClubWithStaff } from './factories';

/** Rasmi qo'yilguncha kutadi (muqova fonda yasaladi) */
async function waitIcon(prisma: PrismaService, gameId: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const g = await prisma.game.findUniqueOrThrow({ where: { id: gameId } });
    if (g.iconUrl) return g.iconUrl;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("Rasm qo'yilmadi");
}

describe("O'yin rasmlari — istalgan format va avtomatik muqova (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app?.close();
  });

  async function login(role: 'OWNER' | 'CASHIER') {
    const s = await createClubWithStaff(prisma, role);
    const res = await http
      .post('/auth/admin/login')
      .send({ login: s.login, password: s.password })
      .expect(200);
    return { club: s.club, auth: { Authorization: 'Bearer ' + (res.body.accessToken as string) } };
  }

  it("rasmsiz o'yinga neon muqova qo'yiladi; GIF/BMP yuklansa JPEG'ga aylanadi", async () => {
    const { club, auth } = await login('OWNER');
    const base = '/clubs/' + club.id + '/games';
    const game = await http
      .post(base)
      .set(auth)
      .send({ name: 'Counter-Strike 1.6', exePath: 'D:\\game\\CS\\hl.exe', args: '-game cstrike' })
      .expect(201);
    expect(game.body.iconUrl).toBeNull();
    // Testda tarmoq o'chiq (GAME_ICON_ONLINE=false) — neon muqova
    const auto = await waitIcon(prisma, game.body.id as string);
    expect(auto).toMatch(/^asset:/);
    const img = await http.get('/assets/' + auto.slice('asset:'.length)).expect(200);
    expect(img.headers['content-type']).toBe('image/jpeg');
    const meta = await Jimp.read(img.body as Buffer);
    expect([meta.bitmap.width, meta.bitmap.height]).toEqual([600, 900]);

    // GIF yuklash — JPEG bo'lib saqlanadi, avtomatik muqova o'chadi
    const gif = await new Jimp({ width: 40, height: 60, color: 0xff0000ff }).getBuffer(
      JimpMime.gif,
    );
    const up = await http
      .post(`${base}/${game.body.id}/icon`)
      .set(auth)
      .attach('file', gif, { filename: 'cs.gif', contentType: 'image/gif' })
      .expect(201);
    expect(up.body.iconUrl).not.toBe(auto);
    await http.get('/assets/' + auto.slice('asset:'.length)).expect(404);
    const saved = await http.get('/assets/' + (up.body.iconUrl as string).slice(6)).expect(200);
    expect(saved.headers['content-type']).toBe('image/jpeg');

    // Rasm bo'lmagan fayl — 400
    await http
      .post(`${base}/${game.body.id}/icon`)
      .set(auth)
      .attach('file', Buffer.from('salom'), { filename: 'x.png', contentType: 'image/png' })
      .expect(400);

    // Olib tashlangan rasm "Avtomatik topish" bilan qayta qo'yiladi
    await http.patch(`${base}/${game.body.id}`).set(auth).send({ iconUrl: null }).expect(200);
    const r = await http
      .post(base + '/icons/auto')
      .set(auth)
      .expect(201);
    expect(r.body).toEqual({ missing: 1, checked: 1 });
    expect(await waitIcon(prisma, game.body.id as string)).toMatch(/^asset:/);

    // Kassir — 403
    const cashier = await login('CASHIER');
    await http.post(`/clubs/${cashier.club.id}/games/icons/auto`).set(cashier.auth).expect(403);
  });

  it("rasmlar agenti: admin yuklagan rasmga tegmaydi, eski yozuvlarni manbasi bo'yicha tasniflaydi", async () => {
    const { club, auth } = await login('OWNER');
    const base = '/clubs/' + club.id + '/games';
    const mk = async (name: string) =>
      (
        await http
          .post(base)
          .set(auth)
          .send({ name, exePath: 'C:\\G\\' + name + '.exe' })
          .expect(201)
      ).body as { id: string };
    const auto = await mk('Dota 2');
    const manual = await mk('Valorant');
    const autoIcon = await waitIcon(prisma, auto.id);
    expect((await prisma.game.findUniqueOrThrow({ where: { id: auto.id } })).iconSource).toBe(
      'NEON',
    );

    // Admin yuklagan rasm — UPLOAD; PATCH bilan o'sha qiymat qayta yuborilsa manba o'zgarmaydi
    await waitIcon(prisma, manual.id);
    const png = await new Jimp({ width: 200, height: 300, color: 0x00ff00ff }).getBuffer(
      JimpMime.png,
    );
    const up = await http
      .post(`${base}/${manual.id}/icon`)
      .set(auth)
      .attach('file', png, { filename: 'v.png', contentType: 'image/png' })
      .expect(201);
    expect(up.body.iconSource).toBe('UPLOAD');
    await http
      .patch(`${base}/${auto.id}`)
      .set(auth)
      .send({ iconUrl: autoIcon, sortOrder: 3 })
      .expect(200);
    expect((await prisma.game.findUniqueOrThrow({ where: { id: auto.id } })).iconSource).toBe(
      'NEON',
    );

    // Eski yozuvlar (manbasiz): neon muqova taniladi, boshqa rasm — admin yuklagan deb saqlanadi
    await prisma.game.updateMany({ where: { clubId: club.id }, data: { iconSource: null } });
    const r = await http
      .post(base + '/icons/auto')
      .set(auth)
      .expect(201);
    expect(r.body).toEqual({ missing: 0, checked: 2 });
    for (let i = 0; i < 50; i++) {
      const left = await prisma.game.count({ where: { clubId: club.id, iconSource: null } });
      if (left === 0) break;
      await new Promise((res) => setTimeout(res, 100));
    }
    const after = await prisma.game.findMany({
      where: { clubId: club.id },
      select: { id: true, iconUrl: true, iconSource: true },
    });
    const byId = new Map(after.map((g) => [g.id, g]));
    expect(byId.get(auto.id)).toEqual({ id: auto.id, iconUrl: autoIcon, iconSource: 'NEON' });
    expect(byId.get(manual.id)).toEqual({
      id: manual.id,
      iconUrl: up.body.iconUrl,
      iconSource: 'UPLOAD',
    });
    // Keyingi tekshiruvda admin rasmi hisobga olinmaydi
    expect(
      (
        await http
          .post(base + '/icons/auto')
          .set(auth)
          .expect(201)
      ).body,
    ).toEqual({
      missing: 0,
      checked: 1,
    });
  });

  it('yuklangan kichik ikonka (dastur belgisi) topilgan muqova bilan almashadi; katta yuklangan rasm qoladi', async () => {
    const { club, auth } = await login('OWNER');
    const base = '/clubs/' + club.id + '/games';
    const mk = async (name: string) =>
      (
        await http
          .post(base)
          .set(auth)
          .send({ name, exePath: 'C:\\G\\' + name + '.exe' })
          .expect(201)
      ).body as { id: string };
    const tiny = await mk('Kichik ikonka');
    const big = await mk('Katta rasm');
    await Promise.all([waitIcon(prisma, tiny.id), waitIcon(prisma, big.id)]);
    const upload = async (id: string, w: number, h: number) =>
      (
        await http
          .post(`${base}/${id}/icon`)
          .set(auth)
          .attach(
            'file',
            await new Jimp({ width: w, height: h, color: 0xff0000ff }).getBuffer(JimpMime.png),
            { filename: 'i.png', contentType: 'image/png' },
          )
          .expect(201)
      ).body as { iconUrl: string; iconSource: string };
    const tinyUp = await upload(tiny.id, 32, 32);
    const bigUp = await upload(big.id, 200, 300);
    expect(tinyUp.iconSource).toBe('UPLOAD');

    // Tarmoq testda o'chiq — topilgan Steam muqovasini soxtalaymiz
    const icons = app.get(GameIconService);
    const cover = await new Jimp({ width: 600, height: 900, color: 0x0000ffff }).getBuffer(
      JimpMime.jpeg,
    );
    const spy = vi.spyOn(icons, 'coverFor').mockResolvedValue({ data: cover, source: 'STEAM' });
    try {
      expect(await icons.improve(club.id)).toBe(1);
    } finally {
      spy.mockRestore();
    }
    const after = await prisma.game.findMany({
      where: { id: { in: [tiny.id, big.id] } },
      select: { id: true, iconUrl: true, iconSource: true },
    });
    const byId = new Map(after.map((g) => [g.id, g]));
    expect(byId.get(tiny.id)?.iconSource).toBe('STEAM');
    expect(byId.get(tiny.id)?.iconUrl).not.toBe(tinyUp.iconUrl);
    expect(byId.get(big.id)).toMatchObject({ iconUrl: bigUp.iconUrl, iconSource: 'UPLOAD' });
    // Eski ikonka fayli o'chirildi
    expect(
      await prisma.clubAsset.count({ where: { id: tinyUp.iconUrl.slice('asset:'.length) } }),
    ).toBe(0);
  });

  it("rasmlar agenti tugmasiz: eski/rasmsiz o'yinlar ko'riladi, admin havolasi tegilmaydi, oraliqda bir marta", async () => {
    const { club } = await login('OWNER');
    const redis = app.get<import('ioredis').default>(REDIS);
    await redis.del('gameicons:auto');
    const [bare, linked] = await Promise.all([
      prisma.game.create({ data: { clubId: club.id, name: 'Avto sinov', exePath: 'C:\\a.exe' } }),
      prisma.game.create({
        data: {
          clubId: club.id,
          name: 'Havola sinov',
          exePath: 'C:\\b.exe',
          iconUrl: 'https://example.com/cover.jpg',
        },
      }),
    ]);
    const icons = app.get(GameIconService);
    expect(await icons.autoImproveAll(3600)).toBeGreaterThanOrEqual(1);
    const after = await prisma.game.findMany({
      where: { id: { in: [bare.id, linked.id] } },
      select: { id: true, iconUrl: true, iconSource: true },
    });
    const byId = new Map(after.map((g) => [g.id, g]));
    expect(byId.get(bare.id)?.iconSource).toBe('NEON');
    expect(byId.get(bare.id)?.iconUrl).toMatch(/^asset:/);
    expect(byId.get(linked.id)).toMatchObject({
      iconUrl: 'https://example.com/cover.jpg',
      iconSource: 'URL',
    });
    // Qulf — shu oraliqda ikkinchi marta yugurmaydi
    expect(await icons.autoImproveAll(3600)).toBe(0);
    await redis.del('gameicons:auto');
  });
});
