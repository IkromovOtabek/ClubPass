import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';
import { createClubWithStaff } from './factories';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

describe('Menyu mahsuloti rasmi — fayldan yuklash (e2e)', () => {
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

  it('rasm yuklanadi, almashtirilganda eskisi o‘chadi; noto‘g‘ri fayl, rol va klub rad etiladi', async () => {
    const { club, auth } = await login('OWNER');
    const base = '/clubs/' + club.id + '/menu';
    const cat = await http
      .post(base + '/categories')
      .set(auth)
      .send({ name: 'Ichimlik' })
      .expect(201);
    // Kompyuterdagi fayl yo'li havola emas — 400 (skrinshotdagi xato)
    await http
      .post(base + '/items')
      .set(auth)
      .send({
        categoryId: cat.body.id,
        name: 'Cola',
        price: '500000',
        photoUrl: '/Users/a/cola.png',
      })
      .expect(400);
    const item = await http
      .post(base + '/items')
      .set(auth)
      .send({ categoryId: cat.body.id, name: 'Cola', price: '500000' })
      .expect(201);
    const url = `${base}/items/${item.body.id}/photo`;

    const r1 = await http
      .post(url)
      .set(auth)
      .attach('file', PNG, { filename: 'cola.png', contentType: 'image/png' })
      .expect(201);
    expect(r1.body.photoUrl).toMatch(/^asset:/);
    const first = (r1.body.photoUrl as string).slice('asset:'.length);
    const img = await http.get('/assets/' + first).expect(200);
    expect(img.headers['content-type']).toBe('image/png');

    // Fon almashtirilsa ham mahsulot rasmi o'chmaydi
    await http
      .patch('/clubs/' + club.id)
      .set(auth)
      .send({ pcBackground: null })
      .expect(200);
    await http.get('/assets/' + first).expect(200);

    const r2 = await http
      .post(url)
      .set(auth)
      .attach('file', PNG, { filename: 'cola2.png', contentType: 'image/png' })
      .expect(201);
    expect(r2.body.photoUrl).not.toBe(r1.body.photoUrl);
    await http.get('/assets/' + first).expect(404);

    // Rasmni olib tashlash — fayl ham o'chadi
    await http
      .patch(`${base}/items/${item.body.id}`)
      .set(auth)
      .send({ photoUrl: null })
      .expect(200);
    await http.get('/assets/' + (r2.body.photoUrl as string).slice('asset:'.length)).expect(404);

    await http
      .post(url)
      .set(auth)
      .attach('file', Buffer.from('<svg/>'), { filename: 'x.png', contentType: 'image/png' })
      .expect(400);
    await http.post(url).set(auth).expect(400);

    const cashier = await login('CASHIER');
    await http
      .post(`/clubs/${cashier.club.id}/menu/items/${item.body.id}/photo`)
      .set(cashier.auth)
      .attach('file', PNG, { filename: 'c.png', contentType: 'image/png' })
      .expect(403);
    const other = await login('OWNER');
    await http
      .post(`/clubs/${other.club.id}/menu/items/${item.body.id}/photo`)
      .set(other.auth)
      .attach('file', PNG, { filename: 'c.png', contentType: 'image/png' })
      .expect(404);
  });
});
