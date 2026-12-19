import { Injectable, Logger } from '@nestjs/common';
import { LedgerType, Prisma, type User } from '@prisma/client';
import type { TelegramWebAppUser } from '../auth/telegram-init-data';
import { PrismaService } from '../prisma/prisma.service';
import { WalletService } from '../wallet/wallet.service';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly wallets: WalletService,
  ) {}

  /** Telegram foydalanuvchisini topadi yoki hamyoni bilan birga yaratadi. */
  async upsertFromTelegram(tg: TelegramWebAppUser): Promise<User> {
    const telegramId = BigInt(tg.id);
    const existing = await this.prisma.user.findUnique({ where: { telegramId } });
    if (existing) return existing;
    try {
      return await this.prisma.user.create({
        data: { telegramId, firstName: tg.first_name ?? null, wallet: { create: {} } },
      });
    } catch (err) {
      // Birinchi ikki so'rov bir vaqtda kelsa — ikkinchisi yaratilganini oladi
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return this.prisma.user.findUniqueOrThrow({ where: { telegramId } });
      }
      throw err;
    }
  }

  /**
   * Telegram orqali tasdiqlangan telefonni saqlaydi.
   * Raqam boshqa akkauntga bog'langan bo'lsa — 'taken'.
   */
  async setPhone(telegramId: bigint, phone: string): Promise<'saved' | 'taken' | 'no_user'> {
    try {
      const res = await this.prisma.user.updateMany({ where: { telegramId }, data: { phone } });
      return res.count === 1 ? 'saved' : 'no_user';
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      return (await this.claimImported(telegramId, phone)) ? 'saved' : 'taken';
    }
  }

  /**
   * Raqam boshqa dasturdan import qilingan (Telegram'siz, xodim emas) mijozniki bo'lsa — Telegram
   * orqali tasdiqlangan egasi uni oladi: import hisobidagi balans yangi hamyonga ko'chiriladi
   * (ikki MANUAL yozuv), raqam Telegram akkauntiga o'tadi. Aks holda false ("raqam band").
   */
  private async claimImported(telegramId: bigint, phone: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const [identity, account] = await Promise.all([
        tx.user.findFirst({
          where: { phone, telegramId: null, googleId: null, login: null },
          select: { id: true },
        }),
        tx.user.findUnique({ where: { telegramId }, select: { id: true } }),
      ]);
      if (!identity || !account) return false;
      // Lock account rows before reading balances, in the same order as balance imports.
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" IN (${identity.id}::uuid, ${account.id}::uuid)
        ORDER BY "id" FOR NO KEY UPDATE`;
      const imported = await tx.user.findFirst({
        where: { id: identity.id, phone, telegramId: null, googleId: null, login: null },
        include: { wallet: true },
      });
      const owner = await tx.user.findUnique({ where: { telegramId }, include: { wallet: true } });
      if (owner?.phone === phone) return true;
      if (!imported || !owner?.wallet) return false;
      const amount = imported.wallet?.balance ?? 0n;
      if (amount > 0n) {
        await this.wallets.debit(
          {
            walletId: imported.wallet!.id,
            amount,
            type: LedgerType.MANUAL,
            refId: owner.id,
            idempotencyKey: 'claim:' + imported.id + ':out',
          },
          tx,
        );
        await this.wallets.credit(
          {
            walletId: owner.wallet.id,
            amount,
            type: LedgerType.MANUAL,
            refId: imported.id,
            idempotencyKey: 'claim:' + imported.id + ':in',
          },
          tx,
        );
      }
      await tx.user.update({ where: { id: imported.id }, data: { phone: null } });
      await tx.user.update({
        where: { id: owner.id },
        data: { phone, firstName: owner.firstName ?? imported.firstName },
      });
      this.logger.log(
        'Import qilingan mijoz hisobi Telegram akkauntiga biriktirildi: ' + imported.id,
      );
      return true;
    });
  }
}
