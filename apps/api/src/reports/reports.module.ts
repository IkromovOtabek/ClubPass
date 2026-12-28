import { Module } from '@nestjs/common';
import {
  CustomersController,
  CustomerWalletClubsController,
} from '../customers/customers.controller';
import { CustomersService } from '../customers/customers.service';
import { GlavniyCustomersController } from '../glavniy/glavniy-customers.controller';
import { GlavniyModule } from '../glavniy/glavniy.module';
import { WalletModule } from '../wallet/wallet.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

/** Admin panel uchun: sessiyalar ro'yxati, hisobotlar, kassir (mijoz qidirish, naqd to'ldirish). */
@Module({
  imports: [WalletModule, GlavniyModule],
  controllers: [
    ReportsController,
    CustomersController,
    CustomerWalletClubsController,
    GlavniyCustomersController,
  ],
  providers: [ReportsService, CustomersService],
})
export class ReportsModule {}
