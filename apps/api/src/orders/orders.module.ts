import { Global, Module } from '@nestjs/common';
import { WalletModule } from '../wallet/wallet.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

/** Bar buyurtmalari (agent gateway ham ishlatadi). */
@Global()
@Module({
  imports: [WalletModule],
  controllers: [OrdersController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
