import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuditService } from '../src/audit/audit.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';
import { createClubWithStaff, createWallet } from './factories';

describe('Audit jurnali (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let audit: AuditService;
  let http: ReturnType<typeof request>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    audit = app.get(AuditService);
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app?.close();
  });

  async function token(login: string, password: string) {
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    return { Authorization: 'Bearer ' + (res.body.accessToken as string) };
  }

  it("xodim amallarini yozadi, maxfiy maydonlarni yashiradi, filtrlaydi va rol bo'yicha cheklaydi", async () => {
    const { club, login, password, user: ownerUser } = await createClubWithStaff(prisma, 'OWNER');
    const owner = await token(login, password);
    const cashierLogin = 'kassir-' + randomUUID().slice(0, 6);

    const created = await http
      .post('/clubs/' + club.id + '/staff')
      .set(owner)
      .send({ login: cashierLogin, password: 'kassir-pass-1', firstName: 'Ali', role: 'CASHIER' })
      .expect(201);
    const cashier = await token(cashierLogin, 'kassir-pass-1');
    await http
      .post('/clubs/' + club.id + '/shifts')
      .set(cashier)
      .send({ openingCash: '100000' })
      .expect(201);
    // Xato bilan tugagan so'rov yozilmaydi
    await http
      .post('/clubs/' + club.id + '/shifts')
      .set(cashier)
      .send({ openingCash: '100000' })
      .expect(409);

    const list = await http
      .get('/clubs/' + club.id + '/audit')
      .set(owner)
      .expect(200);
    // Kirishlar ham shu klub jurnaliga tushadi (egasi, keyin kassir)
    expect(list.body.map((e: { action: string }) => e.action)).toEqual([
      'shifts.open',
      'auth.login',
      'staff.create',
      'auth.login',
    ]);
    const [shiftEntry, , staffEntry] = list.body;
    expect(shiftEntry).toMatchObject({ suspicious: false, actor: { login: cashierLogin } });
    expect(staffEntry).toMatchObject({
      suspicious: true,
      actor: { id: ownerUser.id, login },
      targetType: 'staff',
      targetId: created.body.id,
      data: { body: { login: cashierLogin, password: '***', role: 'CASHIER' } },
    });
    expect(JSON.stringify(list.body)).not.toContain('kassir-pass-1');

    const suspicious = await http
      .get('/clubs/' + club.id + '/audit?suspicious=true')
      .set(owner)
      .expect(200);
    expect(suspicious.body).toHaveLength(1);
    const byActor = await http
      .get('/clubs/' + club.id + '/audit?actorId=' + ownerUser.id)
      .set(owner)
      .expect(200);
    expect(byActor.body.map((e: { action: string }) => e.action)).toEqual([
      'staff.create',
      'auth.login',
    ]);
    const page2 = await http
      .get('/clubs/' + club.id + '/audit?limit=1&cursor=' + shiftEntry.seq)
      .set(owner)
      .expect(200);
    expect(page2.body.map((e: { action: string }) => e.action)).toEqual(['auth.login']);

    // Kassir jurnalni ko'rmaydi; zanjirni faqat egasi tekshiradi
    await http
      .get('/clubs/' + club.id + '/audit')
      .set(cashier)
      .expect(403);
    const verify = await http
      .get('/clubs/' + club.id + '/audit/verify')
      .set(owner)
      .expect(200);
    expect(verify.body).toEqual({ ok: true, checked: 4, brokenAt: null });
  });

  it("parallel yozuvlarda zanjir uzilmaydi; o'zgartirish va o'chirish DB'da taqiqlangan", async () => {
    const { club, user } = await createClubWithStaff(prisma, 'OWNER');
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        audit.record({ clubId: club.id, actorId: user.id, action: 'test.parallel', data: { i } }),
      ),
    );
    expect(await audit.verify(club.id)).toEqual({ ok: true, checked: 20, brokenAt: null });

    const row = await prisma.auditLog.findFirstOrThrow({
      where: { clubId: club.id },
      orderBy: { seq: 'asc' },
      skip: 5,
    });
    await expect(
      prisma.auditLog.update({ where: { seq: row.seq }, data: { action: 'x' } }),
    ).rejects.toThrow();
    await expect(prisma.auditLog.delete({ where: { seq: row.seq } })).rejects.toThrow();

    // Trigger chetlab o'tilsa ham (masalan, DB egasi) — verify buzilgan joyni topadi
    await prisma.$executeRawUnsafe('ALTER TABLE "AuditLog" DISABLE TRIGGER "AuditLog_append_only"');
    try {
      await prisma.$executeRaw`UPDATE "AuditLog" SET "data" = '{"i": 999}' WHERE "seq" = ${row.seq}`;
    } finally {
      await prisma.$executeRawUnsafe(
        'ALTER TABLE "AuditLog" ENABLE TRIGGER "AuditLog_append_only"',
      );
    }
    expect(await audit.verify(club.id)).toEqual({
      ok: false,
      checked: 5,
      brokenAt: row.seq.toString(),
    });
  });

  it("ledger yozuvi o'zgartirilmaydi va o'chirilmaydi", async () => {
    const wallet = await createWallet(prisma);
    const entry = await prisma.ledgerEntry.create({
      data: { walletId: wallet.id, amount: 100n, type: 'MANUAL', balanceAfter: 100n },
    });
    await expect(
      prisma.ledgerEntry.update({ where: { id: entry.id }, data: { amount: 1n } }),
    ).rejects.toThrow();
    await expect(prisma.ledgerEntry.delete({ where: { id: entry.id } })).rejects.toThrow();
  });
});
