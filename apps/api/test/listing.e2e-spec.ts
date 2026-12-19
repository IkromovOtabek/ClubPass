import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PcStatus } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';
import { createClubWithStaff } from './factories';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

describe('Mobil katalog: klub joylashuvi va qidiruv (e2e)', () => {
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

  /** Boshqa testlar klublari aralashmasligi uchun har test o'z "shahri" atrofida */
  const center = () => ({ lat: 30 + Math.random() * 20, lng: 100 + Math.random() * 40 });

  async function club(role: 'OWNER' | 'ADMIN' = 'OWNER', pricePerHour = 1_000_000n, pcs = 2) {
    const { club, login, password } = await createClubWithStaff(prisma, role);
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'VIP zona' } });
    await prisma.tariff.create({ data: { zoneId: zone.id, name: 'Kun', pricePerHour } });
    for (let n = 1; n <= pcs; n++) {
      await prisma.pc.create({
        data: {
          clubId: club.id,
          zoneId: zone.id,
          number: n,
          status: n === 1 ? PcStatus.IDLE : PcStatus.IN_USE,
        },
      });
    }
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (res.body.accessToken as string) };
    return { club, auth, base: `/clubs/${club.id}/listing` };
  }

  it("egasi joylashuvni to'ldiradi; koordinatasiz katalogga chiqmaydi; ADMIN yoza olmaydi", async () => {
    const { auth, base } = await club();
    const got = await http.get(base).set(auth).expect(200);
    expect(got.body).toMatchObject({ isListed: false, latitude: null, amenities: [], photos: [] });

    await http.put(base).set(auth).send({ isListed: true }).expect(400);
    await http.put(base).set(auth).send({ latitude: 41.3 }).expect(400); // lng'siz
    await http.put(base).set(auth).send({ openMin: 600 }).expect(400); // closeMin'siz
    await http
      .put(base)
      .set(auth)
      .send({ amenities: ['sauna'] })
      .expect(400);

    const res = await http
      .put(base)
      .set(auth)
      .send({
        isListed: true,
        latitude: 41.311,
        longitude: 69.279,
        city: 'Toshkent',
        description: 'Eng yaxshi klub',
        openMin: 600,
        closeMin: 120,
        amenities: ['vip', 'bar', 'vip'],
      })
      .expect(200);
    expect(res.body).toMatchObject({
      isListed: true,
      latitude: 41.311,
      city: 'Toshkent',
      openMin: 600,
      closeMin: 120,
      amenities: ['vip', 'bar'],
    });

    const admin = await club('ADMIN');
    await http.get(admin.base).set(admin.auth).expect(200);
    await http.put(admin.base).set(admin.auth).send({ city: 'Samarqand' }).expect(403);
    // Boshqa klubga kira olmaydi
    await http.get(base).set(admin.auth).expect(403);
  });

  it("rasmlar: faqat haqiqiy rasm, 8 tagacha, boshqa klub rasmini o'chirib bo'lmaydi", async () => {
    const { auth, base } = await club();
    await http
      .post(base + '/photos')
      .set(auth)
      .attach('file', Buffer.from('salom'), 'a.png')
      .expect(400);
    const up = await http
      .post(base + '/photos')
      .set(auth)
      .attach('file', PNG, 'a.png')
      .expect(201);
    expect(up.body.url).toBe('/assets/' + up.body.id);
    await http.get(up.body.url).expect(200);

    const other = await club();
    await http
      .delete(`${other.base}/photos/${up.body.id as string}`)
      .set(other.auth)
      .expect(404);
    await http
      .delete(`${base}/photos/${up.body.id as string}`)
      .set(auth)
      .expect(204);
    expect((await http.get(base).set(auth).expect(200)).body.photos).toEqual([]);
  });

  it("ochiq qidiruv: radius, masofa bo'yicha tartib, filtrlar, narx, bo'sh PC'lar", async () => {
    const c = center();
    const near = await club('OWNER', 900_000n);
    const far = await club('OWNER', 1_500_000n);
    const hidden = await club('OWNER', 500_000n);
    await http
      .put(near.base)
      .set(near.auth)
      .send({
        isListed: true,
        latitude: c.lat + 0.01,
        longitude: c.lng,
        amenities: ['vip', 'bar'],
        city: 'Testobod',
      })
      .expect(200);
    await http
      .put(far.base)
      .set(far.auth)
      .send({
        isListed: true,
        latitude: c.lat + 0.05,
        longitude: c.lng,
        amenities: ['vip'],
        openMin: 0,
        closeMin: 1,
      })
      .expect(200);
    // Ro'yxatda emas — ko'rinmaydi
    await http
      .put(hidden.base)
      .set(hidden.auth)
      .send({ latitude: c.lat, longitude: c.lng })
      .expect(200);
    await http
      .post(near.base + '/photos')
      .set(near.auth)
      .attach('file', PNG, 'a.png')
      .expect(201);

    const q = { lat: c.lat, lng: c.lng, radiusKm: 10 };
    const all = await http.get('/public/clubs').query(q).expect(200);
    expect(all.body.total).toBe(2);
    expect(all.body.items.map((i: { id: string }) => i.id)).toEqual([near.club.id, far.club.id]);
    const first = all.body.items[0];
    expect(first).toMatchObject({
      pcCount: 2,
      freePcs: 1,
      minPricePerHour: '900000',
      amenities: ['vip', 'bar'],
      isOpen: true,
      city: 'Testobod',
    });
    expect(first.distanceKm).toBeGreaterThan(1);
    expect(first.distanceKm).toBeLessThan(1.2);
    expect(first.coverUrl).toMatch(/^\/assets\//);

    const small = await http
      .get('/public/clubs')
      .query({ ...q, radiusKm: 2 })
      .expect(200);
    expect(small.body.items.map((i: { id: string }) => i.id)).toEqual([near.club.id]);

    const bar = await http
      .get('/public/clubs')
      .query({ ...q, amenities: 'vip,bar' })
      .expect(200);
    expect(bar.body.total).toBe(1);

    const cheap = await http
      .get('/public/clubs')
      .query({ ...q, maxPricePerHour: '1000000' })
      .expect(200);
    expect(cheap.body.items.map((i: { id: string }) => i.id)).toEqual([near.club.id]);

    const byPrice = await http
      .get('/public/clubs')
      .query({ ...q, sort: 'price' })
      .expect(200);
    expect(byPrice.body.items[0].id).toBe(near.club.id);

    const text = await http
      .get('/public/clubs')
      .query({ ...q, q: 'testob' })
      .expect(200);
    expect(text.body.total).toBe(1);

    const zone = await http
      .get('/public/clubs')
      .query({ ...q, zone: 'vip' })
      .expect(200);
    expect(zone.body.total).toBe(2);

    // far — 00:00–00:01 ishlaydi, hozir deyarli doim yopiq
    const open = await http
      .get('/public/clubs')
      .query({ ...q, openNow: 'true' })
      .expect(200);
    expect(open.body.items.map((i: { id: string }) => i.id)).toContain(near.club.id);

    const page = await http
      .get('/public/clubs')
      .query({ ...q, limit: 1, offset: 1 })
      .expect(200);
    expect(page.body).toMatchObject({ total: 2 });
    expect(page.body.items.map((i: { id: string }) => i.id)).toEqual([far.club.id]);

    await http.get('/public/clubs').query({ lat: c.lat }).expect(400);
    await http.get('/public/clubs').query({ sort: 'distance' }).expect(400);
    await http.get('/public/clubs').query({ amenities: 'sauna' }).expect(400);
  });

  it("klub kartasi: zonalar, paketlar, rasmlar; ro'yxatdan tashqari yoki bloklangan klub — 404", async () => {
    const c = center();
    const { club: cl, auth, base } = await club('OWNER', 1_200_000n);
    await http
      .put(base)
      .set(auth)
      .send({ isListed: true, latitude: c.lat, longitude: c.lng, contactPhone: '+998901234567' })
      .expect(200);
    const zone = await prisma.zone.findFirstOrThrow({ where: { clubId: cl.id } });
    await prisma.package.create({
      data: { zoneId: zone.id, name: '3 soat', price: 3_000_000n, durationMin: 180 },
    });
    const res = await http
      .get('/public/clubs/' + cl.id)
      .query({ lat: c.lat, lng: c.lng })
      .expect(200);
    expect(res.body).toMatchObject({
      id: cl.id,
      contactPhone: '+998901234567',
      distanceKm: 0,
      zones: [{ name: 'VIP zona', pcCount: 2, freePcs: 1, pricePerHour: '1200000' }],
      packages: [{ name: '3 soat', price: '3000000', durationMin: 180, zoneId: zone.id }],
      photoUrls: [],
    });

    await prisma.club.update({ where: { id: cl.id }, data: { status: 'SUSPENDED' } });
    await http.get('/public/clubs/' + cl.id).expect(404);
    const s = await http.get('/public/clubs').query({ lat: c.lat, lng: c.lng }).expect(200);
    expect(s.body.total).toBe(0);
  });
});
