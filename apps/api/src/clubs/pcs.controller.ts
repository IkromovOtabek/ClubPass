import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PcStatus, type Prisma } from '@prisma/client';
import {
  createPcSchema,
  updatePcSchema,
  type CreatePcInput,
  type UpdatePcInput,
} from '@clubpass/shared';
import { ANY_STAFF, AdminAuth, MANAGERS } from '../auth/decorators';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { ClubScopeService } from './club-scope.service';

/** agentKeyHash hech qachon javobga chiqmaydi. */
const pcSelect = {
  id: true,
  clubId: true,
  zoneId: true,
  number: true,
  status: true,
  lastSeenAt: true,
  createdAt: true,
} as const;

@ApiTags('pcs')
@Controller('clubs/:clubId/pcs')
export class PcsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ClubScopeService,
  ) {}

  @Get()
  @AdminAuth(...ANY_STAFF)
  list(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.prisma.pc.findMany({
      where: { clubId },
      orderBy: { number: 'asc' },
      select: pcSelect,
    });
  }

  @Post()
  @AdminAuth(...MANAGERS)
  @ApiZodBody(createPcSchema)
  async create(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(createPcSchema)) body: CreatePcInput,
  ) {
    await this.scope.zone(clubId, body.zoneId);
    return this.prisma.pc.create({
      data: { clubId, zoneId: body.zoneId, number: body.number },
      select: pcSelect,
    });
  }

  @Patch(':pcId')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(updatePcSchema)
  async update(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
    @Body(new ZodValidationPipe(updatePcSchema)) body: UpdatePcInput,
  ) {
    const pc = await this.scope.pc(clubId, pcId);
    if (body.zoneId) await this.scope.zone(clubId, body.zoneId);

    const data: Prisma.PcUncheckedUpdateInput = {};
    if (body.zoneId) data.zoneId = body.zoneId;
    if (body.number) data.number = body.number;
    if (body.maintenance !== undefined) {
      if (pc.status === PcStatus.IN_USE) {
        throw new ConflictException("Band kompyuterni texnik rejimga o'tkazib bo'lmaydi");
      }
      // Texnik rejimdan chiqqach, agent qayta ulanganda IDLE bo'ladi
      data.status = body.maintenance ? PcStatus.MAINTENANCE : PcStatus.OFFLINE;
    }
    return this.prisma.pc.update({ where: { id: pcId }, data, select: pcSelect });
  }

  @Delete(':pcId')
  @AdminAuth(...MANAGERS)
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
  ) {
    const pc = await this.scope.pc(clubId, pcId);
    if (pc.status === PcStatus.IN_USE)
      throw new ConflictException("Band kompyuterni o'chirib bo'lmaydi");
    await this.prisma.pc.delete({ where: { id: pcId } });
  }
}
