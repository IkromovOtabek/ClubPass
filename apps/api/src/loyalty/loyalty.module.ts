import { Global, Module } from '@nestjs/common';
import { WalletModule } from '../wallet/wallet.module';
import { MeLoyaltyController, PromoCodesController } from './loyalty.controller';
import { LoyaltyService } from './loyalty.service';

/** Global: sessiya va buyurtma servislari keshbek yozadi. */
@Global()
@Module({
  imports: [WalletModule],
  controllers: [MeLoyaltyController, PromoCodesController],
  providers: [LoyaltyService],
  exports: [LoyaltyService],
})
export class LoyaltyModule {}
