import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module';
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
    const meta = await sharp(img.body as Buffer).metadata();
    expect([meta.width, meta.height]).toEqual([600, 900]);

    // GIF yuklash — JPEG bo'lib saqlanadi, avtomatik muqova o'chadi
    const gif = await sharp({
      create: { width: 40, height: 60, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } },
    })
      .gif()
      .toBuffer();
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
    const r = await http.post(base + '/icons/auto').set(auth).expect(201);
    expect(r.body).toEqual({ missing: 1 });
    expect(await waitIcon(prisma, game.body.id as string)).toMatch(/^asset:/);

    // Kassir — 403
    const cashier = await login('CASHIER');
    await http
      .post(`/clubs/${cashier.club.id}/games/icons/auto`)
      .set(cashier.auth)
      .expect(403);
  });
});
