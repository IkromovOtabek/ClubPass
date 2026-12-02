import { Module } from '@nestjs/common';
import { WalletModule } from '../wallet/wallet.module';
import { ClubBookingsController, MeBookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';

@Module({
  imports: [WalletModule],
  controllers: [MeBookingsController, ClubBookingsController],
  providers: [BookingsService],
  exports: [BookingsService],
})
export class BookingsModule {}
