import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { testDatabaseUrls } from './test-env';

/** Test bazasini yaratadi (bo'lmasa), migratsiyalarni qo'llaydi va jadvallarni tozalaydi. */
export default async function setup(): Promise<void> {
  const { baseUrl, testUrl } = testDatabaseUrls();
  const dbName = new URL(testUrl).pathname.slice(1);
  if (!/^[a-z0-9_]+$/.test(dbName)) throw new Error("Test baza nomi noto'g'ri: " + dbName);

  const admin = new PrismaClient({ datasourceUrl: baseUrl });
  try {
    await admin.$executeRawUnsafe('CREATE DATABASE "' + dbName + '"');
  } catch (err) {
    // 42P04 — baza allaqachon bor
    if (!String(err).includes('42P04') && !String(err).includes('already exists')) throw err;
  } finally {
    await admin.$disconnect();
  }

  const prismaBin = path.resolve(__dirname, '../node_modules/.bin/prisma');
  execFileSync(prismaBin, ['migrate', 'deploy'], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: testUrl },
    stdio: 'pipe',
  });

  const db = new PrismaClient({ datasourceUrl: testUrl });
  try {
    await db.$executeRawUnsafe(
      'TRUNCATE "LedgerEntry", "Payment", "Session", "Pc", "Tariff", "Zone", "Staff", "Club", "Wallet", "User" CASCADE',
    );
  } finally {
    await db.$disconnect();
  }
}
