import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LedgerType } from '@prisma/client';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';
import { WalletService } from '../src/wallet/wallet.service';
import { buildContactResponse, buildInitData, createClubWithStaff } from './factories';

describe("Kassa: pul olish/qo'shish, Z-hisobot, balansni tuzatish (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let wallets: WalletService;
  let http: ReturnType<typeof request>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    wallets = app.get(WalletService);
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app?.close();
  });

  async function setup() {
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
    const o = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const owner = { Authorization: 'Bearer ' + (o.body.accessToken as string) };
    const cashierLogin = 'kas-' + randomUUID().slice(0, 6);
    await http
      .post('/clubs/' + club.id + '/staff')
      .set(owner)
      .send({ login: cashierLogin, password: 'kassir-pass-1', firstName: 'K', role: 'CASHIER' })
      .expect(201);
    const c = await http
      .post('/auth/admin/login')
      .send({ login: cashierLogin, password: 'kassir-pass-1' })
      .expect(200);
    const cashier = { Authorization: 'Bearer ' + (c.body.accessToken as string) };
    return { club, owner, cashier, base: '/clubs/' + club.id };
  }

  it('smena yopilishi va razmen birga kelganda hisobotdagi summa yozuvlarga mos', async () => {
    const { cashier, base } = await setup();
    const shift = await http
      .post(base + '/shifts')
      .set(cashier)
      .send({ openingCash: '0' })
      .expect(201);
    const [closed, deposit] = await Promise.all([
      http
        .post(base + '/shifts/' + shift.body.id + '/close')
        .set(cashier)
        .send({ countedCash: '0', note: 'Naqd qoldiq sanaldi' }),
      http
        .post(base + '/shifts/current/deposit')
        .set(cashier)
        .send({ amount: '100000', reason: 'Razmen' }),
    ]);
    expect(closed.status).toBe(200);
    expect([200, 201, 409]).toContain(deposit.status);
    const saved = await prisma.cashShift.findUniqueOrThrow({ where: { id: shift.body.id } });
    const moves = await prisma.cashMovement.findMany({ where: { shiftId: saved.id } });
    expect(saved.expectedCash).toBe(moves.reduce((sum, m) => sum + m.amount, 0n));
  });

  it("pul qo'shish/olish kutilgan naqdga kiradi, olish faqat egasi/admin va qoldiqdan oshmaydi", async () => {
    const { owner, cashier, base } = await setup();
    // Smenasiz — rad
    await http
      .post(base + '/shifts/current/deposit')
      .set(cashier)
      .send({ amount: '100000', reason: 'Razmen' })
      .expect(409);
    const shift = await http
      .post(base + '/shifts')
      .set(cashier)
      .send({ openingCash: '1000000' })
      .expect(201);

    await http
      .post(base + '/shifts/current/deposit')
      .set(cashier)
      .send({ amount: '200000' })
      .expect(400);
    await http
      .post(base + '/shifts/current/deposit')
      .set(cashier)
      .send({ amount: '200000', reason: 'Razmen uchun mayda pul' })
      .expect(201);
    await http
      .post(base + '/shifts/current/withdraw')
      .set(cashier)
      .send({ amount: '100000', reason: 'Suv sotib olindi' })
      .expect(403);
    await http
      .post(base + '/shifts/current/withdraw')
      .set(owner)
      .send({ amount: '1200001', reason: 'Inkassatsiya' })
      .expect(400);
    await http
      .post(base + '/shifts/current/withdraw')
      .set(owner)
      .send({ amount: '700000', reason: 'Inkassatsiya' })
      .expect(201);

    const current = await http
      .get(base + '/shifts/current')
      .set(cashier)
      .expect(200);
    expect(current.body).toMatchObject({
      deposits: '200000',
      withdrawals: '700000',
      expectedCash: '500000',
    });

    const report = await http
      .get(base + '/shifts/' + shift.body.id + '/report')
      .set(cashier)
      .expect(200);
    expect(report.body.movements.map((m: { type: string }) => m.type)).toEqual([
      'DEPOSIT',
      'WITHDRAW',
    ]);
    expect(report.body).toMatchObject({
      openingCash: '1000000',
      expectedCash: '500000',
      walletSessions: '0',
      club: { name: expect.any(String) },
    });

    // Farqsiz yopiladi (izoh shart emas)
    const closed = await http
      .post(base + '/shifts/' + shift.body.id + '/close')
      .set(cashier)
      .send({ countedCash: '500000' })
      .expect(200);
    expect(closed.body.difference).toBe('0');

    // Olish audit'da shubhali
    const wd = await prisma.auditLog.findFirstOrThrow({
      where: { clubId: shift.body.clubId, action: 'shifts.withdraw' },
    });
    expect(wd).toMatchObject({ suspicious: true, reason: 'Inkassatsiya' });
    // Yozuvni o'zgartirib bo'lmaydi
    const mv = await prisma.cashMovement.findFirstOrThrow({ where: { shiftId: shift.body.id } });
    await expect(
      prisma.cashMovement.update({ where: { id: mv.id }, data: { amount: 1n } }),
    ).rejects.toThrow();
  });

  it('hamyonga qo‘shimcha mablag‘: mijoz ruxsati, klub zaxirasi va bitta ledger yozuvi', async () => {
    const { club, owner, cashier, base } = await setup();
    const user = await prisma.user.create({
      data: {
        telegramId: BigInt(randomInt(1, 2 ** 47)),
        firstName: 'Ali',
        wallet: { create: {} },
      },
      include: { wallet: true },
    });
    await wallets.credit({ walletId: user.wallet!.id, amount: 100_000n, type: LedgerType.TOPUP });
    const path = base + '/customers/' + user.id + '/adjust';
    const requestId = randomUUID();
    const tma = { Authorization: 'tma ' + buildInitData({ id: Number(user.telegramId) }) };
    const consentPath = '/me/wallet/clubs/' + club.id;
    const credit = { amount: '50000', reason: 'PC buzildi, qaytarildi', requestId };

    await http
      .post(path)
      .set(cashier)
      .send({ amount: '50000', reason: 'PC buzildi', requestId })
      .expect(403);
    await http.post(path).set(owner).send({ amount: '50000', requestId }).expect(400);
    await http.post(path).set(owner).send({ amount: '0', reason: 'X yoq', requestId }).expect(400);
    await http.post(path).set(owner).send(credit).expect(404);
    await http.put(consentPath).set(tma).expect(204);
    await http.post(path).set(owner).send(credit).expect(402);
    await prisma.club.update({ where: { id: club.id }, data: { walletFundingBalance: 50_000n } });

    const plus = await http.post(path).set(owner).send(credit).expect(201);
    expect(plus.body.customer.balance).toBe('150000');
    // Takroriy bosish — ikkinchi marta qo'shilmaydi
    await http.post(path).set(owner).send(credit).expect(201);
    await http
      .post(path)
      .set(owner)
      .send({ amount: '-999999', reason: 'Ushlab qolish', requestId: randomUUID() })
      .expect(403);
    await http.delete(consentPath).set(tma).expect(204);
    await http.post(path).set(owner).send(credit).expect(404);

    const entries = await prisma.ledgerEntry.findMany({
      where: { walletId: user.wallet!.id, type: LedgerType.MANUAL },
      orderBy: { createdAt: 'asc' },
    });
    expect(entries.map((e) => e.amount)).toEqual([50_000n]);
    expect(entries.every((e) => e.clubId === club.id)).toBe(true);
    expect(
      (await prisma.club.findUniqueOrThrow({ where: { id: club.id } })).walletFundingBalance,
    ).toBe(0n);
    const audit = await prisma.auditLog.count({
      where: { clubId: club.id, action: 'customers.adjust', suspicious: true },
    });
    expect(audit).toBe(2);
  });

  it("import: mijozlar va balanslar (faqat egasi, qayta yuborish bir marta); egasi Telegram orqali raqamini tasdiqlasa balans o'tadi", async () => {
    const { club, owner, cashier, base } = await setup();
    const n = String(randomInt(10_000_000, 99_999_999));
    const phoneA = '+99890' + n.slice(0, 7);
    const phoneB = '+99891' + n.slice(0, 7);
    const requestId = randomUUID();
    const body = {
      rows: [
        { phone: phoneA, name: 'Ali (PanCafe)', balance: '500000' },
        { phone: phoneB, balance: '0' },
      ],
      requestId,
      source: 'PanCafe',
    };
    await http
      .post(base + '/customers/import')
      .set(cashier)
      .send(body)
      .expect(403);
    await http
      .post(base + '/customers/import')
      .set(owner)
      .send({ ...body, rows: [body.rows[0], body.rows[0]] })
      .expect(400);
    await http
      .post(base + '/customers/import')
      .set(owner)
      .send(body)
      .expect(402);
    expect(await prisma.user.count({ where: { phone: { in: [phoneA, phoneB] } } })).toBe(0);
    await prisma.club.update({ where: { id: club.id }, data: { walletFundingBalance: 500_000n } });
    const first = await http
      .post(base + '/customers/import')
      .set(owner)
      .send(body)
      .expect(201);
    expect(first.body).toEqual({
      total: 2,
      credited: 1,
      totalCredited: '500000',
    });
    // Qayta yuborish — hech narsa qo'shilmaydi
    const again = await http
      .post(base + '/customers/import')
      .set(owner)
      .send(body)
      .expect(201);
    expect(again.body).toEqual({ total: 2, credited: 0, totalCredited: '0' });

    const imported = await prisma.user.findUniqueOrThrow({
      where: { phone: phoneA },
      include: { wallet: true },
    });
    expect(imported).toMatchObject({ firstName: 'Ali (PanCafe)', telegramId: null });
    expect(imported.wallet!.balance).toBe(500_000n);
    const credit = await prisma.ledgerEntry.findFirstOrThrow({
      where: { walletId: imported.wallet!.id },
    });
    expect(credit).toMatchObject({ type: 'MANUAL', clubId: club.id, amount: 500_000n });

    // Mijoz Mini App'ni ochib, Telegram orqali shu raqamni tasdiqlaydi — balans uning hamyoniga
    const tgId = randomInt(1, 2 ** 47);
    const tma = { Authorization: 'tma ' + buildInitData({ id: tgId, first_name: 'Ali' }) };
    const me = await http.get('/me').set(tma).expect(200);
    const contact = buildContactResponse({ user_id: tgId, phone_number: phoneA.slice(1) });
    await http.post('/me/phone').set(tma).send({ response: contact }).expect(200);
    const wallet = await http.get('/me/wallet').set(tma).expect(200);
    expect(wallet.body.balance).toBe('500000');
    expect((await http.get('/me').set(tma).expect(200)).body.phone).toBe(phoneA);
    const old = await prisma.user.findUniqueOrThrow({
      where: { id: imported.id },
      include: { wallet: true },
    });
    expect(old.phone).toBeNull();
    expect(old.wallet!.balance).toBe(0n);
    expect(me.body.id).not.toBe(imported.id);
  });
});
