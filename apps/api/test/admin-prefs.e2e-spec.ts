import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';
import { createClubWithStaff } from './factories';

describe('Admin: shaxsiy joylashuv (e2e)', () => {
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
    const { login, password } = await createClubWithStaff(prisma, role);
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    return { Authorization: 'Bearer ' + (res.body.accessToken as string) };
  }

  it("har bir xodim o'z joylashuvini saqlaydi va o'qiydi; noto'g'ri qiymat — 400", async () => {
    const owner = await login('OWNER');
    const cashier = await login('CASHIER');
    await http.get('/admin/me/ui-layout').expect(401);
    expect((await http.get('/admin/me/ui-layout').set(owner).expect(200)).body).toEqual({});

    const layout = {
      reports: { order: ['daily', 'stats'], spans: { daily: 8, stats: 12 }, hidden: ['top'] },
    };
    await http.put('/admin/me/ui-layout').set(owner).send(layout).expect(200);
    expect((await http.get('/admin/me/ui-layout').set(owner).expect(200)).body).toEqual(layout);
    // Boshqa xodimga ta'sir qilmaydi
    expect((await http.get('/admin/me/ui-layout').set(cashier).expect(200)).body).toEqual({});

    await http
      .put('/admin/me/ui-layout')
      .set(owner)
      .send({ reports: { order: [], spans: { daily: 20 }, hidden: [] } })
      .expect(400);
    await http
      .put('/admin/me/ui-layout')
      .set(owner)
      .send({ 'bad id!': { order: [], spans: {}, hidden: [] } })
      .expect(400);

    // Bo'sh obyekt — standartga qaytarish
    await http.put('/admin/me/ui-layout').set(owner).send({}).expect(200);
    expect((await http.get('/admin/me/ui-layout').set(owner).expect(200)).body).toEqual({});
  });
});
