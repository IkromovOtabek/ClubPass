import { Body, Controller, Headers, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  glavniyCustomersSchema,
  glavniyTopupSchema,
  type CustomerSearchQuery,
  type GlavniyTopupInput,
} from '@clubpass/shared';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { CustomersService } from '../customers/customers.service';
import { PrismaService } from '../prisma/prisma.service';
import { GLAVNIY_SECRET_HEADER } from './glavniy.controller';
import { GlavniyService } from './glavniy.service';

/** Bulut: glavniy kassasi mijozni topadi va hamyonini to'ldiradi (glavniy maxfiy kaliti bilan) */
@ApiTags('glavniy')
@Controller('glavniy')
export class GlavniyCustomersController {
  constructor(
    private readonly glavniy: GlavniyService,
    private readonly customers: CustomersService,
    private readonly prisma: PrismaService,
  ) {}

  @Post('customers')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(glavniyCustomersSchema)
  async search(
    @Headers(GLAVNIY_SECRET_HEADER) secret: string | undefined,
    @Body(new ZodValidationPipe(glavniyCustomersSchema)) body: CustomerSearchQuery,
  ) {
    return this.customers.search(await this.glavniy.authenticate(secret), body.q);
  }

  @Post('topup')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(glavniyTopupSchema)
  async topup(
    @Headers(GLAVNIY_SECRET_HEADER) secret: string | undefined,
    @Body(new ZodValidationPipe(glavniyTopupSchema)) body: GlavniyTopupInput,
  ) {
    const clubId = await this.glavniy.authenticate(secret);
    // Smena va xodim sinxronda hali kelmagan bo'lishi mumkin — pul glavniydagi smenada baribir bor
    const [staff, shift] = await Promise.all([
      this.prisma.staff.findFirst({ where: { clubId, userId: body.staffId } }),
      this.prisma.cashShift.findFirst({ where: { clubId, id: body.shiftId } }),
    ]);
    const { customer } = await this.customers.cashTopup(
      clubId,
      body.userId,
      staff?.userId ?? null,
      body.amount,
      body.requestId,
      { shiftId: shift?.id ?? null },
    );
    return { customer };
  }
}
