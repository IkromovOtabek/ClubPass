import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import type { Env } from '../config/env';
import { BillingService } from './billing.service';

const QUEUE = 'billing';

/**
 * BullMQ takrorlanuvchi job: har BILLING_TICK_SEC soniyada processDue().
 * Bitta scheduler — bir nechta API instansiyasida ham tick bitta marta bajariladi.
 */
@Injectable()
export class BillingWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BillingWorker.name);
  private connection?: Redis;
  private queue?: Queue;
  private worker?: Worker;

  constructor(
    private readonly billing: BillingService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.get('BILLING_WORKER_ENABLED', { infer: true })) {
      this.logger.log("Billing worker o'chirilgan (BILLING_WORKER_ENABLED=false)");
      return;
    }
    const tickMs = this.config.get('BILLING_TICK_SEC', { infer: true }) * 1000;
    this.connection = new Redis(this.config.get('REDIS_URL', { infer: true }), {
      maxRetriesPerRequest: null,
    });
    this.queue = new Queue(QUEUE, { connection: this.connection });
    await this.queue.upsertJobScheduler(
      'billing-tick',
      { every: tickMs },
      { name: 'tick', opts: { removeOnComplete: 100, removeOnFail: 100 } },
    );
    this.worker = new Worker(
      QUEUE,
      async () => {
        const stats = await this.billing.processDue();
        if (stats.charged + stats.ended > 0) this.logger.debug('Billing: ' + JSON.stringify(stats));
        return stats;
      },
      { connection: this.connection, concurrency: 1 },
    );
    this.worker.on('failed', (_job, err) =>
      this.logger.error('Billing tick xatosi: ' + err.message),
    );
    this.logger.log('Billing worker ishga tushdi (har ' + tickMs / 1000 + ' s)');
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
    await this.connection?.quit().catch(() => undefined);
  }
}
