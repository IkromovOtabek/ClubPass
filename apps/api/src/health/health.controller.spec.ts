import { HttpException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  async function build(queryRaw: () => Promise<unknown>): Promise<HealthController> {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: PrismaService, useValue: { $queryRaw: queryRaw } }],
    }).compile();
    return moduleRef.get(HealthController);
  }

  it('baza ishlasa ok qaytaradi', async () => {
    const controller = await build(async () => [{ '?column?': 1 }]);
    await expect(controller.check()).resolves.toMatchObject({ status: 'ok', db: 'up' });
  });

  it('baza ishlamasa 503 beradi', async () => {
    const controller = await build(async () => {
      throw new Error('connection refused');
    });
    await expect(controller.check()).rejects.toBeInstanceOf(HttpException);
    await expect(controller.check()).rejects.toMatchObject({ status: 503 });
  });
});
