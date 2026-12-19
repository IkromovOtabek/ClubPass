import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma, type User } from '@prisma/client';
import type { CustomerProfile, CustomerTokens } from '@clubpass/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { CustomerTokensService } from './customer-tokens.service';
import { GoogleIdTokenService, type GoogleIdentity } from './google-id-token.service';

export function customerProfile(u: User): CustomerProfile {
  return {
    id: u.id,
    firstName: u.firstName,
    phone: u.phone,
    email: u.email,
    hasTelegram: u.telegramId !== null,
    hasGoogle: u.googleId !== null,
  };
}

const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

/** Mobil ilova: Google bilan kirish/ro'yxatdan o'tish, tokenlar, hisob bog'lash. */
@Injectable()
export class CustomerAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly google: GoogleIdTokenService,
    readonly tokens: CustomerTokensService,
  ) {}

  async session(user: User): Promise<CustomerTokens> {
    return { ...(await this.tokens.issue(user)), user: customerProfile(user) };
  }

  /** Google akkaunti bo'yicha topiladi yoki yaratiladi (email bo'yicha boshqa hisobga ulanmaydi) */
  async loginWithGoogle(idToken: string): Promise<CustomerTokens> {
    const g = await this.google.verify(idToken);
    return this.session(await this.upsertGoogle(g));
  }

  private async upsertGoogle(g: GoogleIdentity): Promise<User> {
    const existing = await this.prisma.user.findUnique({ where: { googleId: g.sub } });
    if (existing) {
      return g.email && existing.email !== g.email
        ? this.prisma.user.update({ where: { id: existing.id }, data: { email: g.email } })
        : existing;
    }
    try {
      return await this.prisma.user.create({
        data: { googleId: g.sub, email: g.email, firstName: g.name, wallet: { create: {} } },
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        return this.prisma.user.findUniqueOrThrow({ where: { googleId: g.sub } });
      }
      throw err;
    }
  }

  async refresh(refreshToken: string): Promise<CustomerTokens> {
    const { user, tokens } = await this.tokens.rotate(refreshToken);
    return { ...tokens, user: customerProfile(user) };
  }

  /** Kirgan hisobga Google'ni ulash. Boshqa hisobdagi Google — 409 (hisoblar birlashtirilmaydi). */
  async linkGoogle(user: User, idToken: string): Promise<CustomerProfile> {
    const g = await this.google.verify(idToken);
    if (user.googleId === g.sub) return customerProfile(user);
    if (user.googleId) throw new ConflictException('Bu hisobga boshqa Google akkaunti ulangan');
    try {
      const updated = await this.prisma.user.update({
        where: { id: user.id },
        data: { googleId: g.sub, email: g.email ?? user.email },
      });
      return customerProfile(updated);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException('Bu Google akkaunti boshqa ClubPass hisobiga ulangan');
      }
      throw err;
    }
  }
}
