import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';

/** Prisma xatolarini tushunarli HTTP javoblarga aylantiradi. */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  catch(err: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const map: Record<string, [number, string]> = {
      P2002: [HttpStatus.CONFLICT, 'Bunday yozuv allaqachon mavjud'],
      P2003: [HttpStatus.CONFLICT, "Bog'liq yozuvlar mavjud, amalni bajarib bo'lmaydi"],
      P2025: [HttpStatus.NOT_FOUND, 'Yozuv topilmadi'],
    };
    const [status, message] = map[err.code] ?? [
      HttpStatus.INTERNAL_SERVER_ERROR,
      'Ichki server xatosi',
    ];
    res.status(status).json({ statusCode: status, message });
  }
}
