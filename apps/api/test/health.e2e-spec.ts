import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { healthResponseSchema } from '@clubpass/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { SPEEDTEST_BYTES } from '../src/app-links/speedtest.controller';
import { setupApp } from '../src/setup-app';

// Haqiqiy Postgres kerak: lokal `pnpm db:up`, CI'da service konteyner.
describe('Ochiq endpointlar: health, speedtest, app/download (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it("200 va to'g'ri sxema qaytaradi", async () => {
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    const body = healthResponseSchema.parse(res.body);
    expect(body).toMatchObject({ status: 'ok', db: 'up' });
  });

  it('agent/speedtest 512 KB keshlanmaydigan fayl beradi', async () => {
    const res = await request(app.getHttpServer())
      .get('/agent/speedtest')
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect((res.body as Buffer).length).toBe(SPEEDTEST_BYTES);
  });

  it("app/download telefon turiga qarab yo'naltiradi", async () => {
    const res = await request(app.getHttpServer())
      .get('/app/download')
      .set('User-Agent', 'Mozilla/5.0 (Linux; Android 14) Mobile')
      .expect(302);
    expect(res.headers.location).toMatch(/^https:\/\//);
  });
});
