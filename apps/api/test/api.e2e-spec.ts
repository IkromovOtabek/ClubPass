import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomInt } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';
import { buildContactResponse, buildInitData, createClubWithStaff } from './factories';

describe('API (e2e)', () => {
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

  async function login(l: string, password: string): Promise<string> {
    const res = await http.post('/auth/admin/login').send({ login: l, password }).expect(200);
    return res.body.accessToken as string;
  }

  describe('admin auth', () => {
    it("noto'g'ri parol — 401", async () => {
      const { login: l } = await createClubWithStaff(prisma, 'OWNER');
      await http.post('/auth/admin/login').send({ login: l, password: 'wrong-pass-1' }).expect(401);
    });

    it('tokensiz yoki buzilgan token — 401', async () => {
      await http.get('/clubs').expect(401);
      await http.get('/clubs').set('Authorization', 'Bearer abc.def.ghi').expect(401);
    });

    it("noto'g'ri DTO — 400", async () => {
      await http.post('/auth/admin/login').send({ login: 'ab' }).expect(400);
    });
  });

  describe("clubId bo'yicha cheklov va rollar", () => {
    it("xodim faqat o'z klubini ko'radi, begona klubga 403", async () => {
      const a = await createClubWithStaff(prisma, 'OWNER');
      const b = await createClubWithStaff(prisma, 'OWNER');
      const token = await login(a.login, a.password);
      const auth = { Authorization: 'Bearer ' + token };

      const mine = await http.get('/clubs').set(auth).expect(200);
      expect(mine.body).toHaveLength(1);
      expect(mine.body[0]).toMatchObject({ id: a.club.id, role: 'OWNER' });

      await http
        .get('/clubs/' + a.club.id)
        .set(auth)
        .expect(200);
      await http
        .get('/clubs/' + b.club.id)
        .set(auth)
        .expect(403);
      await http
        .get('/clubs/' + b.club.id + '/pcs')
        .set(auth)
        .expect(403);
      await http
        .post('/clubs/' + b.club.id + '/zones')
        .set(auth)
        .send({ name: 'X' })
        .expect(403);
      await http.get('/clubs/not-a-uuid/zones').set(auth).expect(403);
    });

    it("kassir o'qiy oladi, lekin zona yarata olmaydi", async () => {
      const c = await createClubWithStaff(prisma, 'CASHIER');
      const auth = { Authorization: 'Bearer ' + (await login(c.login, c.password)) };
      await http
        .get('/clubs/' + c.club.id + '/zones')
        .set(auth)
        .expect(200);
      await http
        .post('/clubs/' + c.club.id + '/zones')
        .set(auth)
        .send({ name: 'VIP' })
        .expect(403);
    });

    it("ichki obyekt boshqa klubniki bo'lsa — 404", async () => {
      const a = await createClubWithStaff(prisma, 'OWNER');
      const b = await createClubWithStaff(prisma, 'OWNER');
      const foreignZone = await prisma.zone.create({ data: { clubId: b.club.id, name: 'B zona' } });
      const auth = { Authorization: 'Bearer ' + (await login(a.login, a.password)) };

      await http
        .post('/clubs/' + a.club.id + '/pcs')
        .set(auth)
        .send({ zoneId: foreignZone.id, number: 1 })
        .expect(404);
      await http
        .patch('/clubs/' + a.club.id + '/zones/' + foreignZone.id)
        .set(auth)
        .send({ name: 'Buzildi' })
        .expect(404);
    });
  });

  describe('klubni sozlash oqimi', () => {
    it("zona → tarif → PC; pul satr ko'rinishida; takroriy PC raqami 409", async () => {
      const o = await createClubWithStaff(prisma, 'OWNER');
      const auth = { Authorization: 'Bearer ' + (await login(o.login, o.password)) };
      const base = '/clubs/' + o.club.id;

      const zone = await http
        .post(base + '/zones')
        .set(auth)
        .send({ name: 'VIP' })
        .expect(201);
      const tariff = await http
        .post(base + '/tariffs')
        .set(auth)
        .send({ zoneId: zone.body.id, name: 'Kunduzgi', pricePerHour: '1800000' })
        .expect(201);
      expect(tariff.body.pricePerHour).toBe('1800000');

      await http
        .post(base + '/tariffs')
        .set(auth)
        .send({ zoneId: zone.body.id, name: 'Xato', pricePerHour: 15.5 })
        .expect(400);
      await http
        .post(base + '/tariffs')
        .set(auth)
        .send({ zoneId: zone.body.id, name: 'Xato', pricePerHour: '100', activeFromMin: 60 })
        .expect(400);

      const pc = await http
        .post(base + '/pcs')
        .set(auth)
        .send({ zoneId: zone.body.id, number: 7 })
        .expect(201);
      expect(pc.body).toMatchObject({ number: 7, status: 'OFFLINE' });
      expect(pc.body).not.toHaveProperty('agentKeyHash');
      await http
        .post(base + '/pcs')
        .set(auth)
        .send({ zoneId: zone.body.id, number: 7 })
        .expect(409);

      const maint = await http
        .patch(base + '/pcs/' + pc.body.id)
        .set(auth)
        .send({ maintenance: true })
        .expect(200);
      expect(maint.body.status).toBe('MAINTENANCE');

      // Zonada PC bor — o'chirib bo'lmaydi
      await http
        .delete(base + '/zones/' + zone.body.id)
        .set(auth)
        .expect(409);
    });
  });

  describe('Telegram mijoz (/me)', () => {
    it("birinchi so'rovda foydalanuvchi va hamyon yaratiladi", async () => {
      const tgId = randomInt(1, 2 ** 47);
      const auth = { Authorization: 'tma ' + buildInitData({ id: tgId, first_name: 'Vali' }) };

      const me = await http.get('/me').set(auth).expect(200);
      expect(me.body).toMatchObject({ telegramId: String(tgId), firstName: 'Vali', balance: '0' });

      await http.get('/me').set(auth).expect(200);
      expect(await prisma.user.count({ where: { telegramId: BigInt(tgId) } })).toBe(1);

      const ledger = await http.get('/me/wallet/ledger?limit=5').set(auth).expect(200);
      expect(ledger.body).toEqual({ items: [], nextCursor: null });
    });

    it('telefon: imzo, egasi va bandligi tekshiriladi', async () => {
      const tgId = randomInt(1, 2 ** 47);
      const auth = { Authorization: 'tma ' + buildInitData({ id: tgId }) };
      const phone = '998' + String(randomInt(100_000_000, 999_999_999));

      // imzosi buzilgan
      const forged = buildContactResponse(
        { user_id: tgId, phone_number: phone },
        { botToken: '1:x' },
      );
      await http.post('/me/phone').set(auth).send({ response: forged }).expect(400);
      // boshqa odamning kontakti
      const other = buildContactResponse({ user_id: tgId + 1, phone_number: phone });
      await http.post('/me/phone').set(auth).send({ response: other }).expect(403);

      const ok = buildContactResponse({ user_id: tgId, phone_number: phone });
      const res = await http.post('/me/phone').set(auth).send({ response: ok }).expect(200);
      expect(res.body).toEqual({ phone: '+' + phone });
      expect((await http.get('/me').set(auth).expect(200)).body.phone).toBe('+' + phone);

      // xuddi shu raqam boshqa akkauntda — 409
      const tg2 = tgId + 2;
      const auth2 = { Authorization: 'tma ' + buildInitData({ id: tg2 }) };
      const dup = buildContactResponse({ user_id: tg2, phone_number: '+' + phone });
      await http.post('/me/phone').set(auth2).send({ response: dup }).expect(409);
    });

    it('soxta initData — 401', async () => {
      await http
        .get('/me')
        .set('Authorization', 'tma auth_date=1&hash=' + 'a'.repeat(64))
        .expect(401);
      await http.get('/me').expect(401);
    });
  });

  it('Swagger hujjati ochiladi', async () => {
    const res = await http.get('/docs-json').expect(200);
    expect(res.body.info.title).toBe('ClubPass API');
    expect(Object.keys(res.body.paths)).toEqual(
      expect.arrayContaining(['/auth/admin/login', '/me', '/clubs/{clubId}/tariffs']),
    );
    await http.get('/docs').expect(200);
  });

  // Oxirida turishi shart: limitdan oshgan IP ttl davomida bloklanadi va keyingi login'lar 429 oladi
  it("login'da ko'p urinish — 429 (rate limit)", async () => {
    const prev = process.env.AUTH_THROTTLE_LIMIT;
    process.env.AUTH_THROTTLE_LIMIT = '2';
    try {
      const body = { login: 'nobody-here', password: 'wrong-pass-1' };
      await http.post('/auth/admin/login').send(body);
      await http.post('/auth/admin/login').send(body);
      await http.post('/auth/admin/login').send(body).expect(429);
    } finally {
      process.env.AUTH_THROTTLE_LIMIT = prev;
    }
  });
});
