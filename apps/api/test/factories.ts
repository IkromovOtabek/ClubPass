import { randomInt, randomUUID } from 'node:crypto';
import type { PrismaClient, StaffRole } from '@prisma/client';
import { hashPassword } from '../src/auth/password';
import { signInitData } from '../src/auth/telegram-init-data';
import { TEST_BOT_TOKEN } from './test-env';

export async function createWallet(prisma: PrismaClient, balance = 0n) {
  const user = await prisma.user.create({
    data: { telegramId: BigInt(randomInt(1, 2 ** 47)), wallet: { create: { balance } } },
    include: { wallet: true },
  });
  return user.wallet!;
}

export async function createClubWithStaff(prisma: PrismaClient, role: StaffRole) {
  const password = 'test-password-123';
  const login = 'staff-' + randomUUID().slice(0, 8);
  const user = await prisma.user.create({
    data: { login, passwordHash: await hashPassword(password) },
  });
  const club = await prisma.club.create({
    data: { name: 'Test klub ' + login, ownerId: user.id },
  });
  await prisma.staff.create({ data: { clubId: club.id, userId: user.id, role } });
  return { user, club, login, password };
}

/** Haqiqiy Telegram imzosi bilan initData (test bot tokeni bilan). */
export function buildInitData(
  user: { id: number; first_name?: string },
  opts: { authDate?: Date; botToken?: string; startParam?: string } = {},
): string {
  const params = new URLSearchParams();
  params.set('auth_date', String(Math.floor((opts.authDate ?? new Date()).getTime() / 1000)));
  params.set('query_id', 'AAH' + randomUUID().slice(0, 8));
  params.set('user', JSON.stringify(user));
  if (opts.startParam) params.set('start_param', opts.startParam);
  params.set('hash', signInitData(params, opts.botToken ?? TEST_BOT_TOKEN).toString('hex'));
  return params.toString();
}

/** requestContact() javobi kabi imzolangan satr: contact=<json>&auth_date=..&hash=.. */
export function buildContactResponse(
  contact: { user_id: number; phone_number: string; first_name?: string },
  opts: { botToken?: string } = {},
): string {
  const params = new URLSearchParams();
  params.set('contact', JSON.stringify({ first_name: 'Test', ...contact }));
  params.set('auth_date', String(Math.floor(Date.now() / 1000)));
  params.set('hash', signInitData(params, opts.botToken ?? TEST_BOT_TOKEN).toString('hex'));
  return params.toString();
}
