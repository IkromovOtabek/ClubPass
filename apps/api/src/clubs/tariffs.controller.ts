import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  createTariffSchema,
  updateTariffSchema,
  type CreateTariffInput,
  type UpdateTariffInput,
} from '@clubpass/shared';
import { ANY_STAFF, AdminAuth, MANAGERS } from '../auth/decorators';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { ClubScopeService } from './club-scope.service';

@ApiTags('tariffs')
@Controller('clubs/:clubId/tariffs')
export class TariffsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ClubScopeService,
  ) {}

  @Get()
  @AdminAuth(...ANY_STAFF)
  @ApiQuery({ name: 'zoneId', required: false })
  list(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Query('zoneId', new ParseUUIDPipe({ optional: true })) zoneId?: string,
  ) {
    return this.prisma.tariff.findMany({
      where: { zone: { clubId }, ...(zoneId ? { zoneId } : {}) },
      orderBy: [{ zoneId: 'asc' }, { createdAt: 'asc' }],
    });
  }

  @Post()
  @AdminAuth(...MANAGERS)
  @ApiZodBody(createTariffSchema)
  async create(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(createTariffSchema)) body: CreateTariffInput,
  ) {
    await this.scope.zone(clubId, body.zoneId);
    return this.prisma.tariff.create({ data: body });
  }

  @Patch(':tariffId')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(updateTariffSchema)
  async update(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('tariffId', ParseUUIDPipe) tariffId: string,
    @Body(new ZodValidationPipe(updateTariffSchema)) body: UpdateTariffInput,
  ) {
    await this.scope.tariff(clubId, tariffId);
    return this.prisma.tariff.update({ where: { id: tariffId }, data: body });
  }

  /** Sessiyalarda ishlatilgan tarifni o'chirib bo'lmaydi (409) — o'rniga isActive=false qiling. */
  @Delete(':tariffId')
  @AdminAuth(...MANAGERS)
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('tariffId', ParseUUIDPipe) tariffId: string,
  ) {
    await this.scope.tariff(clubId, tariffId);
    await this.prisma.tariff.delete({ where: { id: tariffId } });
  }
}
