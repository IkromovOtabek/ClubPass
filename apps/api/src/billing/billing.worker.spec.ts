import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import type { BillingService } from './billing.service';
import { BillingWorker } from './billing.worker';

/** Klub ichidagi server (OFFLINE_MODE): navbatsiz, taymer bilan */
describe('BillingWorker lokal rejimda', () => {
  const config = {
    get: (key: string) =>
      ({ BILLING_WORKER_ENABLED: true, BILLING_TICK_SEC: 5, OFFLINE_MODE: true })[key],
  } as unknown as ConfigService<Env, true>;

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('har tickda bir marta, ustma-ust tushmasdan va xatodan keyin ham davom etadi', async () => {
    let release: () => void = () => undefined;
    const processDue = vi
      .fn()
      .mockImplementationOnce(() => new Promise<void>((r) => (release = r)))
      .mockRejectedValueOnce(new Error('baza uzildi'))
      .mockResolvedValue({ charged: 0, ended: 0 });
    const worker = new BillingWorker({ processDue } as unknown as BillingService, config);
    await worker.onModuleInit();

    await vi.advanceTimersByTimeAsync(15_000);
    expect(processDue).toHaveBeenCalledTimes(1); // birinchisi hali tugamagan

    release();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(processDue).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(processDue).toHaveBeenCalledTimes(3);

    await worker.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(processDue).toHaveBeenCalledTimes(3);
  });
});
