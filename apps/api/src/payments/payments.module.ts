import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { WalletModule } from '../wallet/wallet.module';
import { ClickService } from './click.service';
import { PaymeService } from './payme.service';
import { MyPaymentsController, PaymentCallbacksController } from './payments.controller';
import { PaymentsService } from './payments.service';

/** Onlayn to'ldirish: Click SHOP API va Payme Merchant API. */
@Module({
  imports: [WalletModule, UsersModule],
  controllers: [MyPaymentsController, PaymentCallbacksController],
  providers: [PaymentsService, ClickService, PaymeService],
})
export class PaymentsModule {}
