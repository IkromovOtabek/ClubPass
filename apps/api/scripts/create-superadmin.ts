/**
 * Platforma super adminini yaratish yoki mavjud foydalanuvchiga huquq berish / olish.
 * Super admin faqat shu skript orqali beriladi (ochiq API yo'q).
 *
 *   pnpm --filter @clubpass/api create-superadmin -- --login super --name "Otabek"
 *   pnpm --filter @clubpass/api create-superadmin -- --login super --revoke
 *   pnpm --filter @clubpass/api create-superadmin -- --login super --reset-password
 *
 * Parol terminaldan so'raladi (yoki SUPERADMIN_PASSWORD muhit o'zgaruvchisidan) — buyruqlar
 * tarixida qolmasligi uchun argument sifatida berilmaydi.
 */
import { hashPassword } from '../src/auth/password';
import { PrismaService } from '../src/prisma/prisma.service';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

let pipedRest = '';

/** Parolni ekranda ko'rsatmasdan o'qiydi (terminal bo'lmasa — stdin'dan keyingi qator). */
function readHidden(prompt: string): Promise<string> {
  const stdin = process.stdin;
  process.stdout.write(prompt);
  stdin.setEncoding('utf8');
  if (!stdin.isTTY) {
    return new Promise((resolve, reject) => {
      const take = (): boolean => {
        const nl = pipedRest.indexOf('\n');
        if (nl < 0) return false;
        const line = pipedRest.slice(0, nl).replace(/\r$/, '');
        pipedRest = pipedRest.slice(nl + 1);
        process.stdout.write('\n');
        resolve(line);
        return true;
      };
      if (take()) return;
      const cleanup = (): void => {
        stdin.off('data', onData);
        stdin.off('end', onEnd);
        stdin.pause();
      };
      const onData = (chunk: string): void => {
        pipedRest += chunk;
        if (take()) cleanup();
      };
      const onEnd = (): void => {
        cleanup();
        reject(new Error('Parol kiritilmadi'));
      };
      stdin.on('data', onData);
      stdin.on('end', onEnd);
      stdin.resume();
    });
  }
  return new Promise((resolve, reject) => {
    let value = '';
    const finish = (): void => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      process.stdout.write('\n');
    };
    const onData = (chunk: string): void => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          finish();
          resolve(value);
          return;
        }
        if (ch === '\u0003') {
          finish();
          reject(new Error('Bekor qilindi'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.setRawMode(true);
    stdin.on('data', onData);
    stdin.resume();
  });
}

async function askPassword(): Promise<string> {
  const fromEnv = process.env.SUPERADMIN_PASSWORD;
  const password = fromEnv ?? (await readHidden("Parol (kamida 12 belgi, ekranda ko'rinmaydi): "));
  if (password.length < 12) throw new Error("Parol kamida 12 belgi bo'lsin");
  if (!fromEnv && (await readHidden('Parolni takrorlang: ')) !== password) {
    throw new Error('Parollar mos kelmadi');
  }
  return password;
}

async function main(): Promise<void> {
  const login = arg('login');
  if (!login || !/^[A-Za-z0-9._-]{3,64}$/.test(login)) {
    console.error(
      'Foydalanish: create-superadmin -- --login <login> [--name <ism>] [--revoke | --reset-password]',
    );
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
    if (process.argv.includes('--reset-password')) {
      if (!existing?.isSuperAdmin) throw new Error('Super admin topilmadi');
      const passwordHash = await hashPassword(await askPassword());
      await prisma.user.update({ where: { login }, data: { passwordHash } });
      console.log(login + ': parol yangilandi');
      return;
    }
    if (existing) {
      await prisma.user.update({ where: { login }, data: { isSuperAdmin: true } });
      console.log(login + ": mavjud foydalanuvchiga super admin huquqi berildi (parol o'zgarmadi)");
      return;
    }
    const password = await askPassword();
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
