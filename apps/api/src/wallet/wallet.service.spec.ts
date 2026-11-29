import { randomUUID } from 'node:crypto';
import { LedgerType } from '@prisma/client';
import { createWallet } from '../../test/factories';
import { PrismaService } from '../prisma/prisma.service';
import { InsufficientFundsException, WalletService } from './wallet.service';

// Haqiqiy Postgres bilan integratsion test (qulflar va CHECK constraint'ni tekshirish uchun).
describe('WalletService (Postgres)', () => {
  const prisma = new PrismaService();
  const wallets = new WalletService(prisma);
  const clubId = randomUUID();

  beforeAll(async () => {
    const owner = await prisma.user.create({
      data: { login: 'wallet-test-' + clubId.slice(0, 8) },
    });
    await prisma.club.create({ data: { id: clubId, name: 'Wallet test', ownerId: owner.id } });
  });

  afterAll(() => prisma.$disconnect());

  const charge = (walletId: string, amount: bigint) =>
    wallets.debit({ walletId, amount, type: LedgerType.SESSION_CHARGE, clubId });

  async function ledgerSum(walletId: string): Promise<bigint> {
    const agg = await prisma.ledgerEntry.aggregate({ where: { walletId }, _sum: { amount: true } });
    return agg._sum.amount ?? 0n;
  }

  it('bir vaqtdagi 100 ta debit balansni aniq saqlaydi', async () => {
    const start = 100n * 1_000n;
    const wallet = await createWallet(prisma, start);

    const results = await Promise.allSettled(
      Array.from({ length: 100 }, () => charge(wallet.id, 1_000n)),
    );

    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(0);
    const after = await prisma.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
    expect(after.balance).toBe(0n);

    const entries = await prisma.ledgerEntry.findMany({ where: { walletId: wallet.id } });
    expect(entries).toHaveLength(100);
    // Har bir yozuvning balanceAfter'i takrorlanmas — yechimlar ketma-ket bajarilgan
    const balances = new Set(entries.map((e) => e.balanceAfter));
    expect(balances.size).toBe(100);
    expect(start + (await ledgerSum(wallet.id))).toBe(after.balance);
  });

  it("balans yetmasa ortiqcha debit'lar rad etiladi, balans manfiy bo'lmaydi", async () => {
    const wallet = await createWallet(prisma, 50n * 1_000n);

    const results = await Promise.allSettled(
      Array.from({ length: 100 }, () => charge(wallet.id, 1_000n)),
    );

    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(50);
    expect(failed).toHaveLength(50);
    for (const f of failed) expect(f.reason).toBeInstanceOf(InsufficientFundsException);

    const after = await prisma.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
    expect(after.balance).toBe(0n);
    expect(await prisma.ledgerEntry.count({ where: { walletId: wallet.id } })).toBe(50);
  });

  it("aralash credit/debit'da balans = boshlang'ich + ledger yig'indisi", async () => {
    const start = 10_000n;
    const wallet = await createWallet(prisma, start);

    await Promise.allSettled(
      Array.from({ length: 100 }, (_, i) =>
        i % 2 === 0
          ? wallets.credit({ walletId: wallet.id, amount: 700n, type: LedgerType.TOPUP })
          : charge(wallet.id, 900n),
      ),
    );

    const after = await prisma.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
    expect(after.balance >= 0n).toBe(true);
    expect(start + (await ledgerSum(wallet.id))).toBe(after.balance);
  });

  it('bir xil idempotencyKey bilan takroriy credit bitta yozuv beradi', async () => {
    const wallet = await createWallet(prisma, 0n);
    const key = 'payment:' + randomUUID();

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        wallets.credit({
          walletId: wallet.id,
          amount: 5_000n,
          type: LedgerType.TOPUP,
          idempotencyKey: key,
        }),
      ),
    );

    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    const after = await prisma.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
    expect(after.balance).toBe(5_000n);
    expect(await prisma.ledgerEntry.count({ where: { walletId: wallet.id } })).toBe(1);
  });

  it("noto'g'ri amallarni rad etadi", async () => {
    const wallet = await createWallet(prisma, 1_000n);
    await expect(
      wallets.debit({ walletId: wallet.id, amount: 0n, type: LedgerType.MANUAL }),
    ).rejects.toThrow(/musbat/);
    await expect(
      wallets.debit({ walletId: wallet.id, amount: 100n, type: LedgerType.SESSION_CHARGE }),
    ).rejects.toThrow(/clubId/);
    await expect(
      wallets.credit({ walletId: wallet.id, amount: 100n, type: LedgerType.SESSION_CHARGE }),
    ).rejects.toThrow(/ruxsat/);
  });

  it("DB darajasida ham balans manfiy bo'la olmaydi (CHECK)", async () => {
    const wallet = await createWallet(prisma, 100n);
    await expect(
      prisma.wallet.update({ where: { id: wallet.id }, data: { balance: -1n } }),
    ).rejects.toThrow();
  });
});
