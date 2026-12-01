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
import { PcStatus, SessionStatus, type Prisma } from '@prisma/client';
import {
  ServerToAgentEvent,
  SessionEndReason,
  createPcSchema,
  pcCommandSchema,
  updatePcSchema,
  type CreatePcInput,
  type PcCommandInput,
  type PcLockPayload,
  type UpdatePcInput,
} from '@clubpass/shared';
import { ANY_STAFF, AdminAuth, MANAGERS } from '../auth/decorators';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { generateAgentKey, hashAgentKey } from '../realtime/agent-key';
import { RealtimeService } from '../realtime/realtime.service';
import { SessionsService } from '../sessions/sessions.service';
import { AgentPairingService } from './agent-pairing.service';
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
    private readonly realtime: RealtimeService,
    private readonly sessions: SessionsService,
    private readonly pairing: AgentPairingService,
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
      const online = this.realtime.isAgentOnline(pcId);
      data.status = body.maintenance
        ? PcStatus.MAINTENANCE
        : online
          ? PcStatus.IDLE
          : PcStatus.OFFLINE;
    }
    const updated = await this.prisma.pc.update({ where: { id: pcId }, data, select: pcSelect });
    if (data.status) {
      // Texnik rejimga o'tsa — "texnik xizmat" ekrani; chiqsa — oddiy qulf (agent sessiyasiz ochilgan bo'lsa ham)
      const lock: PcLockPayload = { maintenance: updated.status === PcStatus.MAINTENANCE };
      this.realtime.toAgent(pcId, ServerToAgentEvent.PcLock, lock);
      this.sessions.emitPc(pcId, clubId, updated.status, updated.lastSeenAt);
      if (updated.status === PcStatus.IDLE) await this.sessions.reissueQr(pcId);
    }
    return updated;
  }

  /**
   * PC amallari:
   * - `lock` — faol sessiya bo'lsa majburan tugatadi (ADMIN), PC'ni oddiy qulf (QR) holatiga qaytaradi;
   * - `unlock` — sessiyasiz ochish (xodim uchun): PC texnik rejimga o'tadi, billing yo'q;
   * - `reboot` — kompyuterni qayta yuklash (band bo'lmasa).
   */
  @Post(':pcId/command')
  @HttpCode(HttpStatus.OK)
  @AdminAuth(...MANAGERS)
  @ApiZodBody(pcCommandSchema)
  async command(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
    @Body(new ZodValidationPipe(pcCommandSchema)) body: PcCommandInput,
  ) {
    const pc = await this.scope.pc(clubId, pcId);
    const online = this.realtime.isAgentOnline(pcId);

    if (body.action === 'lock') {
      const active = await this.prisma.session.findFirst({
        where: { pcId, status: SessionStatus.ACTIVE },
        select: { id: true },
      });
      if (active) {
        await this.sessions.end(active.id, SessionEndReason.Admin, SessionStatus.FORCE_ENDED);
      }
      const current = await this.prisma.pc.findUniqueOrThrow({ where: { id: pcId } });
      if (current.status === PcStatus.MAINTENANCE) {
        await this.prisma.pc.update({
          where: { id: pcId },
          data: { status: online ? PcStatus.IDLE : PcStatus.OFFLINE },
        });
      }
      const lock: PcLockPayload = { maintenance: false };
      this.realtime.toAgent(pcId, ServerToAgentEvent.PcLock, lock);
      if (current.status === PcStatus.MAINTENANCE) {
        const updated = await this.prisma.pc.findUniqueOrThrow({ where: { id: pcId } });
        this.sessions.emitPc(pcId, clubId, updated.status, updated.lastSeenAt);
        if (updated.status === PcStatus.IDLE) await this.sessions.reissueQr(pcId);
      }
    } else {
      if (!online) throw new ConflictException('Agent ulanmagan');
      if (pc.status === PcStatus.IN_USE) {
        throw new ConflictException('Kompyuter band — avval sessiyani tugating');
      }
      if (body.action === 'unlock') {
        const updated = await this.prisma.pc.update({
          where: { id: pcId },
          data: { status: PcStatus.MAINTENANCE },
        });
        this.realtime.toAgent(pcId, ServerToAgentEvent.PcUnlock);
        this.sessions.emitPc(pcId, clubId, updated.status, updated.lastSeenAt);
      } else {
        this.realtime.toAgent(pcId, ServerToAgentEvent.PcReboot);
      }
    }
    return this.prisma.pc.findUniqueOrThrow({ where: { id: pcId }, select: pcSelect });
  }

  /** Agentni ro'yxatdan o'tkazish uchun bir martalik kod (AGENT_PAIRING_TTL_SEC amal qiladi). */
  @Post(':pcId/pairing-code')
  @AdminAuth(...MANAGERS)
  async pairingCode(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
  ) {
    await this.scope.pc(clubId, pcId);
    return this.pairing.issue(pcId);
  }

  /**
   * Yangi agent kaliti: eski kalit darhol bekor bo'ladi (ulangan agent uziladi).
   * Kalit faqat shu javobda bir marta ko'rsatiladi, DB'da hash saqlanadi.
   */
  @Post(':pcId/agent-key')
  @AdminAuth(...MANAGERS)
  async rotateAgentKey(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
  ) {
    const pc = await this.scope.pc(clubId, pcId);
    if (pc.status === PcStatus.IN_USE) {
      throw new ConflictException("Band kompyuter kalitini almashtirib bo'lmaydi");
    }
    const agentKey = generateAgentKey();
    await this.prisma.pc.update({
      where: { id: pcId },
      data: { agentKeyHash: hashAgentKey(agentKey) },
    });
    this.realtime.disconnectAgent(pcId);
    return { pcId, agentKey };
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
