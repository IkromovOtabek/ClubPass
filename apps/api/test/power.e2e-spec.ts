import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { SmartPlugService, TUYA_CLIENT } from '../src/power/smart-plug.service';
import { TuyaError, type TuyaCredentials } from '../src/power/tuya.client';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';
import { createClubWithStaff } from './factories';

/** Tuya Cloud o'rniga: chaqiruvlarni yozib boradi */
class FakeTuya {
  calls: string[] = [];
  validSecret = 'a'.repeat(32);
  async verify(c: TuyaCredentials) {
    if (c.secret !== this.validSecret) throw new TuyaError('sign invalid', 1004);
  }
  async listDevices() {
    return [
      { id: 'plug-aaa111', name: 'PC10 rozetka', online: true },
      { id: 'plug-bbb222', name: 'Zaxira', online: false },
    ];
  }
  async switchCodes() {
    return ['switch_1'];
  }
  async setSwitch(_c: TuyaCredentials, deviceId: string, code: string, on: boolean) {
    this.calls.push(`${deviceId}:${code}:${on ? 'on' : 'off'}`);
  }
}

describe('Aqlli rozetka orqali yoqish (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  const tuya = new FakeTuya();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TUYA_CLIENT)
      .useValue(tuya)
      .compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    app.get(SmartPlugService).offDelayMs = 0;
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app?.close();
  });

  async function login(l: string, password: string) {
    const res = await http.post('/auth/admin/login').send({ login: l, password }).expect(200);
    return { Authorization: 'Bearer ' + (res.body.accessToken as string) };
  }

  it("hisob ulanadi, rozetka PC'ga bog'lanadi va yoniq PC'siz yoqish rozetka bilan bo'ladi", async () => {
    const { club, login: l, password } = await createClubWithStaff(prisma, 'OWNER');
    const auth = await login(l, password);
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Z' } });
    const [pc, pc2] = await Promise.all(
      [10, 11].map((number) =>
        prisma.pc.create({ data: { clubId: club.id, zoneId: zone.id, number } }),
      ),
    );
    const base = '/clubs/' + club.id;

    // Rozetkasiz va MAC'siz — tushunarli 409
    await http
      .post(base + '/pcs/' + pc!.id + '/command')
      .set(auth)
      .send({ action: 'wake' })
      .expect(409);

    // Noto'g'ri kalit — Tuya rad etadi (502), saqlanmaydi
    await http
      .put(base + '/power-integration')
      .set(auth)
      .send({
        provider: 'TUYA',
        region: 'EU',
        clientId: 'abcdef123456',
        clientSecret: 'b'.repeat(32),
      })
      .expect(502);
    await http
      .put(base + '/power-integration')
      .set(auth)
      .send({
        provider: 'TUYA',
        region: 'EU',
        clientId: 'abcdef123456',
        clientSecret: tuya.validSecret,
      })
      .expect(200);
    const view = await http
      .get(base + '/power-integration')
      .set(auth)
      .expect(200);
    expect(view.body).toEqual({
      provider: 'TUYA',
      region: 'EU',
      clientId: 'abcdef123456',
      hasSecret: true,
    });
    const stored = await prisma.powerIntegration.findUniqueOrThrow({ where: { clubId: club.id } });
    expect(stored.secretEnc).not.toContain(tuya.validSecret);
    // Sirsiz tahrir — eskisi qoladi
    await http
      .put(base + '/power-integration')
      .set(auth)
      .send({ provider: 'TUYA', region: 'EU', clientId: 'abcdef123456' })
      .expect(200);

    // Rozetka PC #10 ga; o'sha rozetkani boshqa PC'ga — 409
    await http
      .put(base + '/pcs/' + pc!.id + '/plug')
      .set(auth)
      .send({ deviceId: 'plug-aaa111' })
      .expect(200);
    await http
      .put(base + '/pcs/' + pc2!.id + '/plug')
      .set(auth)
      .send({ deviceId: 'plug-aaa111' })
      .expect(409);
    const devices = await http
      .get(base + '/power-integration/devices')
      .set(auth)
      .expect(200);
    expect(devices.body).toEqual([
      expect.objectContaining({ id: 'plug-aaa111', pcId: pc!.id, switchCodes: ['switch_1'] }),
      expect.objectContaining({ id: 'plug-bbb222', pcId: null }),
    ]);

    // Klubda yoniq PC yo'q — rozetka o'chirib-yoqiladi
    const res = await http
      .post(base + '/pcs/' + pc!.id + '/command')
      .set(auth)
      .send({ action: 'wake' })
      .expect(200);
    expect(res.body).toMatchObject({ method: 'plug' });
    await new Promise((r) => setTimeout(r, 50));
    expect(tuya.calls).toEqual(['plug-aaa111:switch_1:off', 'plug-aaa111:switch_1:on']);
    // Takror bosish — 60 s himoya
    await http
      .post(base + '/pcs/' + pc!.id + '/command')
      .set(auth)
      .send({ action: 'wake' })
      .expect(409);

    // Hisob o'chirilsa — bog'lanishlar ham
    await http
      .delete(base + '/power-integration')
      .set(auth)
      .expect(204);
    const after = await prisma.pc.findUniqueOrThrow({ where: { id: pc!.id } });
    expect(after.plugDeviceId).toBeNull();
  });

  it("faqat egasi sozlaydi; boshqa klub PC'si topilmaydi", async () => {
    const owner = await createClubWithStaff(prisma, 'OWNER');
    const admin = await createClubWithStaff(prisma, 'ADMIN');
    await prisma.staff.create({
      data: { clubId: owner.club.id, userId: admin.user.id, role: 'ADMIN' },
    });
    const adminAuth = await login(admin.login, admin.password);
    const ownerAuth = await login(owner.login, owner.password);
    const base = '/clubs/' + owner.club.id;
    await http
      .put(base + '/power-integration')
      .set(adminAuth)
      .send({
        provider: 'TUYA',
        region: 'EU',
        clientId: 'abcdef123456',
        clientSecret: tuya.validSecret,
      })
      .expect(403);
    await http
      .get(base + '/power-integration')
      .set(adminAuth)
      .expect(200);

    const otherZone = await prisma.zone.create({ data: { clubId: admin.club.id, name: 'Z' } });
    const foreign = await prisma.pc.create({
      data: { clubId: admin.club.id, zoneId: otherZone.id, number: 1 },
    });
    await http
      .put(base + '/pcs/' + foreign.id + '/plug')
      .set(ownerAuth)
      .send({ deviceId: null })
      .expect(404);
  });
});
