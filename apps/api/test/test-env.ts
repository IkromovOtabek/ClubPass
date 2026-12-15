import { config } from 'dotenv';
import path from 'node:path';

config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });

/** Testlar alohida `<db>_test` bazada ishlaydi — dev ma'lumotlariga tegmaydi. */
export function testDatabaseUrls(): { baseUrl: string; testUrl: string } {
  const baseUrl = process.env.DATABASE_URL;
  if (!baseUrl) throw new Error('DATABASE_URL topilmadi (.env yoki CI env)');
  const url = new URL(baseUrl);
  const dbName = url.pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) url.pathname = '/' + dbName + '_test';
  return { baseUrl, testUrl: url.toString() };
}

/** Testlar Redis'ning 1-bazasida (dev 0-bazada). */
function testRedisUrl(): string {
  const url = new URL(process.env.REDIS_URL ?? 'redis://localhost:6381');
  url.pathname = '/1';
  return url.toString();
}

export const TEST_BOT_TOKEN = '123456:TEST-bot-token';
export const TEST_CLICK_SECRET = 'test-click-secret';
export const TEST_PAYME_KEY = 'test-payme-key';
export const TEST_MEDIA_SECRET = 'test-media-secret-0123456789';

export function testEnv(): Record<string, string> {
  return {
    NODE_ENV: 'test',
    DATABASE_URL: testDatabaseUrls().testUrl,
    REDIS_URL: testRedisUrl(),
    // Billing testlarda processDue() soxta soat bilan qo'lda chaqiriladi
    BILLING_WORKER_ENABLED: 'false',
    // O'yin rasmlari testlarda Steam/OpenAI'ga chiqmaydi — faqat neon muqova
    GAME_ICON_ONLINE: 'false',
    GAME_AUTO_IMPORT: 'false',
    // Rasmlar agenti testda o'zi ishga tushmaydi (autoImproveAll qo'lda chaqiriladi)
    GAME_ICONS_AUTO_HOURS: '0',
    JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
    TELEGRAM_BOT_TOKEN: TEST_BOT_TOKEN,
    // Testlarda Telegram'ga ulanilmaydi (dev .env'da polling yoqilgan bo'lsa ham)
    TELEGRAM_BOT_MODE: 'off',
    TELEGRAM_INITDATA_MAX_AGE_SEC: '86400',
    // e2e'da ko'p login bor; limitning o'zi alohida testda tekshiriladi
    AUTH_THROTTLE_LIMIT: '1000',
    // Onlayn to'lovlar: soxta merchant kalitlari (provayderlarga ulanilmaydi)
    CLICK_SERVICE_ID: '1111',
    CLICK_MERCHANT_ID: '2222',
    CLICK_SECRET_KEY: TEST_CLICK_SECRET,
    PAYME_MERCHANT_ID: 'test-payme-merchant',
    PAYME_KEY: TEST_PAYME_KEY,
    PAYME_TEST_MODE: 'true',
    // Kameralar: media server autentifikatsiyasi (MediaMTX testlarda ishlamaydi)
    MEDIA_AUTH_SECRET: TEST_MEDIA_SECRET,
    MEDIA_PUBLISH_URL: 'rtsp://media.test:8554',
  };
}
