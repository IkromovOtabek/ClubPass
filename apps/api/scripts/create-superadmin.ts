/**
 * Platforma super adminini yaratish yoki mavjud foydalanuvchiga huquq berish / olish.
 * Super admin faqat shu skript orqali beriladi (ochiq API yo'q).
 *
 *   pnpm --filter @clubpass/api create-superadmin -- --login super --name "Otabek"
 *   pnpm --filter @clubpass/api create-superadmin -- --login super --revoke
 *
 * Parol terminaldan so'raladi (yoki SUPERADMIN_PASSWORD muhit o'zgaruvchisidan) — buyruqlar
 * tarixida qolmasligi uchun argument sifatida berilmaydi.
 */
import { createInterface } from 'node:readline/promises';
import { hashPassword } from '../src/auth/password';
import { PrismaService } from '../src/prisma/prisma.service';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function askPassword(): Promise<string> {
  if (process.env.SUPERADMIN_PASSWORD) return process.env.SUPERADMIN_PASSWORD;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question('Parol (kamida 12 belgi): ');
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const login = arg('login');
  if (!login || !/^[A-Za-z0-9._-]{3,64}$/.test(login)) {
    console.error('Foydalanish: create-superadmin -- --login <login> [--name <ism>] [--revoke]');
    process.exit(1);
  }
  const prisma = new PrismaService();
  try {
    const existing = await prisma.user.findUnique({ where: { login } });
    if (process.argv.includes('--revoke')) {
      if (!existing) throw new Error('Foydalanuvchi topilmadi');
      await prisma.user.update({ where: { login }, data: { isSuperAdmin: false } });
      console.log(login + ': super admin huquqi olindi');
      return;
    }
    if (existing) {
      await prisma.user.update({ where: { login }, data: { isSuperAdmin: true } });
      console.log(login + ": mavjud foydalanuvchiga super admin huquqi berildi (parol o'zgarmadi)");
      return;
    }
    const password = await askPassword();
    if (password.length < 12) throw new Error("Parol kamida 12 belgi bo'lsin");
    await prisma.user.create({
      data: {
        login,
        firstName: arg('name') ?? 'Super admin',
        passwordHash: await hashPassword(password),
        isSuperAdmin: true,
      },
    });
    console.log(login + ': super admin yaratildi');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
