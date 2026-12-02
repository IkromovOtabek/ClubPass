import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { BillingService } from './billing.service';
import { BillingWorker } from './billing.worker';

@Module({
  imports: [BookingsModule],
  providers: [BillingService, BillingWorker],
  exports: [BillingService],
})
export class BillingModule {}
