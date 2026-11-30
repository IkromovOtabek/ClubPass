/**
 * Dev/sinov: mijoz hamyonini to'ldirish (Click/Payme'gacha — Bosqich 6). WalletService orqali, ledger bilan.
 *
 *   pnpm --filter @clubpass/api dev:topup -- --tg <telegramId> --sum 50000
 *
 * Foydalanuvchi Mini App'ni kamida bir marta ochgan (yoki botga /start yozgan) bo'lishi kerak.
 */
import { LedgerType } from '@prisma/client';
import { sumToTiyin } from '@clubpass/shared';
import { PrismaService } from '../src/prisma/prisma.service';
import { WalletService } from '../src/wallet/wallet.service';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error("Prod'da ishlatilmaydi");
  const tg = arg('tg');
  const sum = arg('sum');
  if (!tg || !/^\d+$/.test(tg) || !sum || !/^[1-9]\d{0,9}$/.test(sum)) {
    console.error("Foydalanish: dev:topup -- --tg <telegramId> --sum <so'm>");
    process.exit(1);
  }
  const prisma = new PrismaService();
  try {
    const user = await prisma.user.findUnique({
      where: { telegramId: BigInt(tg) },
      include: { wallet: true },
    });
    if (!user?.wallet) throw new Error('Foydalanuvchi topilmadi: avval Mini App yoki /start');
    const entry = await new WalletService(prisma).credit({
      walletId: user.wallet.id,
      amount: sumToTiyin(BigInt(sum)),
      type: LedgerType.MANUAL,
    });
    console.log('Balans: ' + entry.balanceAfter / 100n + " so'm");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error((err as Error).message);
  process.exit(1);
});
