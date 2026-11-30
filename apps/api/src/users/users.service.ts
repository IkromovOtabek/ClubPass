import { Injectable } from '@nestjs/common';
import { Prisma, type User } from '@prisma/client';
import type { TelegramWebAppUser } from '../auth/telegram-init-data';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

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
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return 'taken';
      }
      throw err;
    }
  }
}
