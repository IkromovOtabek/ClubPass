import { ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';
import { ClubStatus, type Prisma } from '@prisma/client';

export function requireActiveClubWalletFunding(status: ClubStatus | undefined): void {
  if (status !== ClubStatus.ACTIVE) {
    throw new ForbiddenException({
      code: 'CLUB_WALLET_DISABLED',
      message: 'Hamyon amallari faqat faol klubda mavjud',
    });
  }
}

export async function lockActiveClubWalletFunding(tx: Prisma.TransactionClient, clubId: string) {
  const [club] = await tx.$queryRaw<{ status: ClubStatus; walletFundingBalance: bigint }[]>`
    SELECT "status", "walletFundingBalance" FROM "Club" WHERE "id" = ${clubId}::uuid
    FOR NO KEY UPDATE`;
  requireActiveClubWalletFunding(club?.status);
  return club!.walletFundingBalance;
}

export async function spendClubWalletFunding(
  tx: Prisma.TransactionClient,
  clubId: string,
  amount: bigint,
): Promise<void> {
  if (amount < 0n) throw new Error('Klub zaxirasidan manfiy summa yechilmaydi');
  const changed = await tx.club.updateMany({
    where: { id: clubId, status: ClubStatus.ACTIVE, walletFundingBalance: { gte: amount } },
    data: { walletFundingBalance: { decrement: amount } },
  });
  if (changed.count !== 1) {
    throw new HttpException(
      { code: 'CLUB_WALLET_FUNDING_INSUFFICIENT', message: 'Klub hamyon zaxirasi yetarli emas' },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}
