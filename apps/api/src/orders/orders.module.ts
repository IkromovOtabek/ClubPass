import { Global, Module } from '@nestjs/common';
import { WalletModule } from '../wallet/wallet.module';
import { ClubScopeService } from '../clubs/club-scope.service';
import { MyOrdersController, OrdersController, PcOrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

/** Bar buyurtmalari: agent, admin (PC'dagi mijozga) va Mini App «Buyurtmalarim». */
@Global()
@Module({
  imports: [WalletModule],
  controllers: [OrdersController, PcOrdersController, MyOrdersController],
  providers: [OrdersService, ClubScopeService],
  exports: [OrdersService],
})
export class OrdersModule {}
