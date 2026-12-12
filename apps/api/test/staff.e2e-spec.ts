import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';
import { createClubWithStaff } from './factories';

describe('Xodimlarni boshqarish (e2e)', () => {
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

  async function token(login: string, password: string, expect = 200) {
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(expect);
    return { Authorization: 'Bearer ' + (res.body.accessToken as string) };
  }

  it("egasi kassir qo'shadi, rolini va parolini o'zgartiradi, o'chiradi", async () => {
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
    const owner = await token(login, password);
    const base = '/clubs/' + club.id + '/staff';
    const newLogin = 'kassir-' + randomUUID().slice(0, 6);

    const created = await http
      .post(base)
      .set(owner)
      .send({ login: newLogin, password: 'kassir-pass-1', firstName: 'Ali', role: 'CASHIER' })
      .expect(201);
    expect(created.body).toMatchObject({
      role: 'CASHIER',
      user: { login: newLogin, firstName: 'Ali' },
    });
    expect(JSON.stringify(created.body)).not.toContain('passwordHash');
    const staffId = created.body.id as string;

    // Validatsiya va takroriy login
    await http
      .post(base)
      .set(owner)
      .send({ login: newLogin, password: 'kassir-pass-1', firstName: 'Ali', role: 'CASHIER' })
      .expect(409);
    await http
      .post(base)
      .set(owner)
      .send({ login: 'yomon login', password: 'x', firstName: '', role: 'OWNER' })
      .expect(400);

    // Kassir: zalni ko'radi, xodim qo'sha olmaydi va ro'yxatni ko'rmaydi
    const cashier = await token(newLogin, 'kassir-pass-1');
    await http
      .get('/clubs/' + club.id + '/pcs')
      .set(cashier)
      .expect(200);
    await http.get(base).set(cashier).expect(403);
    await http
      .post(base)
      .set(cashier)
      .send({ login: 'x-' + newLogin, password: 'kassir-pass-1', firstName: 'B', role: 'CASHIER' })
      .expect(403);

    // Rol: ADMIN — endi ro'yxatni ko'radi, lekin boshqarolmaydi
    await http
      .patch(base + '/' + staffId)
      .set(owner)
      .send({ role: 'ADMIN' })
      .expect(200);
    const list = await http.get(base).set(cashier).expect(200);
    expect((list.body as { role: string }[]).map((s) => s.role).sort()).toEqual(['ADMIN', 'OWNER']);
    await http
      .patch(base + '/' + staffId)
      .set(cashier)
      .send({ firstName: 'X' })
      .expect(403);

    // Parolni tiklash: eskisi ishlamaydi
    await http
      .patch(base + '/' + staffId)
      .set(owner)
      .send({ password: 'yangi-parol-2' })
      .expect(200);
    await token(newLogin, 'kassir-pass-1', 401);
    await token(newLogin, 'yangi-parol-2');

    // Egasining yozuvi o'zgarmaydi; boshqa klub xodimi — 404
    const ownerRow = (list.body as { id: string; role: string }[]).find((s) => s.role === 'OWNER')!;
    await http
      .patch(base + '/' + ownerRow.id)
      .set(owner)
      .send({ role: 'ADMIN' })
      .expect(403);
    await http
      .delete(base + '/' + ownerRow.id)
      .set(owner)
      .expect(403);
    const other = await createClubWithStaff(prisma, 'CASHIER');
    const otherRow = await prisma.staff.findFirstOrThrow({ where: { clubId: other.club.id } });
    await http
      .delete(base + '/' + otherRow.id)
      .set(owner)
      .expect(404);

    // O'chirish: keyingi so'rovdayoq ruxsat yo'q
    await http
      .delete(base + '/' + staffId)
      .set(owner)
      .expect(204);
    await http
      .get('/clubs/' + club.id + '/pcs')
      .set(cashier)
      .expect(401);
  });
});
