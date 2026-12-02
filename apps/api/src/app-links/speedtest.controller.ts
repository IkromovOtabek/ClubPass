import { Controller, Get, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { randomBytes } from 'node:crypto';

/** Kompyuter ekranidagi internet tezligi o'lchovi uchun yuklab olinadigan hajm */
export const SPEEDTEST_BYTES = 512 * 1024;
const PAYLOAD = randomBytes(SPEEDTEST_BYTES);

/**
 * Agent (mijoz kompyuteri) serverga qadar tezlikni o'lchaydi: bu faylni yuklab olish vaqti → Mbit/s.
 * Siqilmaydigan tasodifiy baytlar, keshlanmaydi. Javob to'g'ridan-to'g'ri yuboriladi — global
 * interceptor'lar (BigInt → JSON) buferga tegmasligi uchun.
 */
@ApiTags('agent')
@Controller('agent')
export class SpeedtestController {
  @Get('speedtest')
  speedtest(@Res() res: Response): void {
    res.set({ 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(PAYLOAD);
  }
}
