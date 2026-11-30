import { Module } from '@nestjs/common';
import { BillingService } from './billing.service';
import { BillingWorker } from './billing.worker';

@Module({
  providers: [BillingService, BillingWorker],
  exports: [BillingService],
})
export class BillingModule {}
