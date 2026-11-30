import { Global, Inject, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { Env } from '../config/env';

export const REDIS = Symbol('REDIS');

/** Vaqt manbai. Testlarda almashtiriladi (billing daqiqalarini simulyatsiya qilish uchun). */
@Injectable()
export class ClockService {
  now(): Date {
    return new Date();
  }
}

@Injectable()
class RedisShutdown implements OnModuleDestroy {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }
}

@Global()
@Module({
  providers: [
    ClockService,
    {
      provide: REDIS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        new Redis(config.get('REDIS_URL', { infer: true }), { lazyConnect: false }),
    },
    RedisShutdown,
  ],
  exports: [ClockService, REDIS],
})
export class InfraModule {}
