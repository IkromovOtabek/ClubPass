import { Controller, Get, HttpCode, HttpException, HttpStatus } from '@nestjs/common';
import type { HealthResponse } from '@clubpass/shared';
import { PrismaService } from '../prisma/prisma.service';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  async check(): Promise<HealthResponse> {
    const uptimeSec = Math.floor(process.uptime());
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { status: 'ok', db: 'up', uptimeSec };
    } catch {
      const body: HealthResponse = { status: 'degraded', db: 'down', uptimeSec };
      throw new HttpException(body, HttpStatus.SERVICE_UNAVAILABLE);
    }
  }
}
