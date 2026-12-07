import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';
import { createClubWithStaff } from './factories';

describe('Zal xaritasi (e2e)', () => {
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

  it('PC katakka joylanadi; band katak 409; koordinatalar birga beriladi; xaritadan olinadi', async () => {
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
    const other = await createClubWithStaff(prisma, 'OWNER');
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Z' } });
    const otherZone = await prisma.zone.create({ data: { clubId: other.club.id, name: 'Z' } });
    const [a, b] = await Promise.all(
      [1, 2].map((number) =>
        prisma.pc.create({ data: { clubId: club.id, zoneId: zone.id, number } }),
      ),
    );
    await prisma.pc.create({
      data: { clubId: other.club.id, zoneId: otherZone.id, number: 1, mapX: 3, mapY: 4 },
    });
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (res.body.accessToken as string) };
    const pcs = '/clubs/' + club.id + '/pcs/';

    // Boshqa klubdagi PC xuddi shu katakda — xalaqit bermaydi
    const placed = await http
      .patch(pcs + a!.id)
      .set(auth)
      .send({ mapX: 3, mapY: 4 })
      .expect(200);
    expect(placed.body).toMatchObject({ mapX: 3, mapY: 4 });
    await http
      .patch(pcs + b!.id)
      .set(auth)
      .send({ mapX: 3, mapY: 4 })
      .expect(409);
    await http
      .patch(pcs + b!.id)
      .set(auth)
      .send({ mapX: 5 })
      .expect(400);
    await http
      .patch(pcs + b!.id)
      .set(auth)
      .send({ mapX: 24, mapY: 0 })
      .expect(400);
    await http
      .patch(pcs + a!.id)
      .set(auth)
      .send({ mapX: null, mapY: null })
      .expect(200);
    await http
      .patch(pcs + b!.id)
      .set(auth)
      .send({ mapX: 3, mapY: 4 })
      .expect(200);
  });
});
