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
import { BookingStatus, PcStatus, Prisma, SessionStatus } from '@prisma/client';
import {
  sessionAddTimeSchema,
  sessionFreeTimeSchema,
  sessionPenaltySchema,
  type SessionAddTimeInput,
  type SessionFreeTimeInput,
  type SessionPenaltyInput,
  ServerToAgentEvent,
  SessionEndReason,
  createPcSchema,
  openCashSessionSchema,
  openFreeSessionSchema,
  pcCommandSchema,
  updatePcSchema,
  type CreatePcInput,
  type OpenCashSessionInput,
  type OpenFreeSessionInput,
  type PcCommandInput,
  type PcLockPayload,
  type UpdatePcInput,
} from '@clubpass/shared';
import { ANY_STAFF, AdminAuth, CurrentAdmin, MANAGERS } from '../auth/decorators';
import type { AdminPrincipal } from '../auth/auth.types';
import { ShiftsService } from '../cash/shifts.service';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { generateAgentKey, hashAgentKey } from '../realtime/agent-key';
import { RealtimeService } from '../realtime/realtime.service';
import { PcPowerService } from '../sessions/pc-power.service';
import { SessionsService } from '../sessions/sessions.service';
import { AgentPairingService } from './agent-pairing.service';
import { ClubScopeService } from './club-scope.service';
import { AuditAction } from '../audit/audit.interceptor';

/** agentKeyHash hech qachon javobga chiqmaydi. */
const pcSelect = {
  id: true,
  clubId: true,
  zoneId: true,
  number: true,
  status: true,
  lastSeenAt: true,
  macAddress: true,
  health: true,
  healthAt: true,
  hostname: true,
  localIp: true,
  connectionType: true,
  linkSpeedMbps: true,
  agentVersion: true,
  hardware: true,
  hardwareAt: true,
  hardwareChangedAt: true,
  plugDeviceId: true,
  mapX: true,
  mapY: true,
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
    private readonly shifts: ShiftsService,
    private readonly power: PcPowerService,
  ) {}

  @Get()
  @AdminAuth(...ANY_STAFF)
  async list(@Param('clubId', ParseUUIDPipe) clubId: string) {
    const pcs = await this.prisma.pc.findMany({
      where: { clubId, archivedAt: null, number: { gt: 0 } },
      orderBy: { number: 'asc' },
      select: { ...pcSelect, agentKeyHash: true },
    });
    // Kalit hash'i chiqmaydi — faqat agent ro'yxatdan o'tganmi
    return pcs.map(({ agentKeyHash, ...pc }) => ({
      ...pc,
      hasAgent: agentKeyHash !== null,
      online: this.realtime.isAgentOnline(pc.id),
    }));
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
    if (body.macAddress !== undefined) data.macAddress = body.macAddress;
    // Xarita katagi (band katak — 409, DB'da unique)
    if (body.mapX !== undefined) {
      data.mapX = body.mapX;
      data.mapY = body.mapY;
    }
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
   * - `shutdown` — kompyuterni o'chirish (band bo'lmasa);
   * - `wake` — o'chiq kompyuterni yoqish (Wake-on-LAN, klubdagi boshqa onlayn agent orqali).
   */
  @Post(':pcId/command')
  @AuditAction((req) => 'pcs.command.' + String((req.body as { action?: string })?.action))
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
    } else if (body.action === 'wake') {
      // O'chiq PC: klubdagi boshqa onlayn agent orqali Wake-on-LAN
      const res = await this.power.wake(pcId);
      return {
        ...(await this.prisma.pc.findUniqueOrThrow({ where: { id: pcId }, select: pcSelect })),
        ...res,
      };
    } else {
      if (!online) throw new ConflictException('Agent ulanmagan');
      const canForce = body.action === 'shutdown' || body.action === 'reboot';
      if (pc.status === PcStatus.IN_USE) {
        // force bilan o'chirish/qayta yuklash: avval faol sessiyani yopamiz
        if (body.force && canForce) {
          const active = await this.prisma.session.findFirst({
            where: { pcId, status: SessionStatus.ACTIVE },
            select: { id: true },
          });
          if (active) {
            await this.sessions.end(active.id, SessionEndReason.Admin, SessionStatus.FORCE_ENDED);
          }
        } else {
          throw new ConflictException('Kompyuter band — avval sessiyani tugating');
        }
      }
      if (body.action === 'unlock') {
        const updated = await this.prisma.pc.update({
          where: { id: pcId },
          data: { status: PcStatus.MAINTENANCE },
        });
        this.realtime.toAgent(pcId, ServerToAgentEvent.PcUnlock);
        this.sessions.emitPc(pcId, clubId, updated.status, updated.lastSeenAt);
      } else if (body.action === 'shutdown') {
        this.realtime.toAgent(pcId, ServerToAgentEvent.PcShutdown);
      } else {
        this.realtime.toAgent(pcId, ServerToAgentEvent.PcReboot);
      }
    }
    return this.prisma.pc.findUniqueOrThrow({ where: { id: pcId }, select: pcSelect });
  }

  /**
   * PC'ni naqd to'laydigan mijoz uchun ochish (kassa smenasi ochiq bo'lishi kerak).
   * Summa tarif bo'yicha daqiqalik hisoblanadi va sessiya yopilganda smenaga tushadi.
   */
  @Post(':pcId/cash-session')
  @AdminAuth(...ANY_STAFF)
  @ApiZodBody(openCashSessionSchema)
  async openCashSession(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(openCashSessionSchema)) body: OpenCashSessionInput,
  ) {
    const pc = await this.scope.pc(clubId, pcId);
    const shift = await this.shifts.requireOpen(clubId);
    // O'chiq PC (MAC yoki aqlli rozetka): avval yoqiladi, agent ulanganda sessiya avtomatik ochiladi
    if (
      pc.status === PcStatus.OFFLINE &&
      !this.realtime.isAgentOnline(pcId) &&
      (pc.macAddress || pc.plugDeviceId)
    ) {
      return this.power.wakeAndStartCash(pcId, {
        staffUserId: admin.userId,
        shiftId: shift.id,
        ...body,
      });
    }
    return this.sessions.startCash(pcId, admin.userId, shift.id, body);
  }

  /**
   * Bepul (cheksiz) sessiya: daqiqalar 0 so'mdan, xodim yopguncha. Faqat egasi/administrator,
   * sabab majburiy (audit'da shubhali). Tarif shart emas; ochiq smena kerak (jarima/bar naqd).
   */
  @Post(':pcId/free-session')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(openFreeSessionSchema)
  async openFreeSession(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(openFreeSessionSchema)) _body: OpenFreeSessionInput,
  ) {
    await this.scope.pc(clubId, pcId);
    const shift = await this.shifts.requireOpen(clubId);
    return this.sessions.startCash(pcId, admin.userId, shift.id, { free: true });
  }

  /** PC'dagi faol sessiyani yopish (naqdda javobdagi totalCharged — olinadigan summa). */
  @Post(':pcId/session/end')
  @HttpCode(HttpStatus.OK)
  @AdminAuth(...ANY_STAFF)
  async endSession(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
  ) {
    await this.scope.pc(clubId, pcId);
    const active = await this.prisma.session.findFirst({
      where: { pcId, status: SessionStatus.ACTIVE },
      select: { id: true },
    });
    if (!active) throw new ConflictException("Bu kompyuterda faol sessiya yo'q");
    return (
      (await this.sessions.end(active.id, SessionEndReason.Admin)) ??
      this.prisma.session.findUniqueOrThrow({ where: { id: active.id } })
    );
  }

  /** Pauza: billing to'xtaydi, PC qulflanadi, sessiya saqlanadi. */
  @Post(':pcId/session/pause')
  @HttpCode(HttpStatus.OK)
  @AdminAuth(...ANY_STAFF)
  async pauseSession(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
  ) {
    await this.scope.pc(clubId, pcId);
    return this.sessions.pause(pcId);
  }

  @Post(':pcId/session/resume')
  @HttpCode(HttpStatus.OK)
  @AdminAuth(...ANY_STAFF)
  async resumeSession(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
  ) {
    await this.scope.pc(clubId, pcId);
    return this.sessions.resume(pcId);
  }

  /** Naqd vaqtli sessiyaga vaqt qo'shish (daqiqa yoki summa). */
  @Post(':pcId/session/add-time')
  @HttpCode(HttpStatus.OK)
  @AdminAuth(...ANY_STAFF)
  @ApiZodBody(sessionAddTimeSchema)
  async addTime(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
    @Body(new ZodValidationPipe(sessionAddTimeSchema)) body: SessionAddTimeInput,
  ) {
    await this.scope.pc(clubId, pcId);
    return this.sessions.addTime(pcId, body);
  }

  /** Bepul daqiqalar (faqat egasi/administrator, sabab bilan — audit'da shubhali). */
  @Post(':pcId/session/free-time')
  @HttpCode(HttpStatus.OK)
  @AdminAuth(...MANAGERS)
  @ApiZodBody(sessionFreeTimeSchema)
  async freeTime(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
    @Body(new ZodValidationPipe(sessionFreeTimeSchema)) body: SessionFreeTimeInput,
  ) {
    await this.scope.pc(clubId, pcId);
    return this.sessions.addFreeTime(pcId, body.minutes);
  }

  /** Qo'shimcha to'lov (jarima) — sessiya summasiga qo'shiladi. */
  @Post(':pcId/session/penalty')
  @HttpCode(HttpStatus.OK)
  @AdminAuth(...MANAGERS)
  @ApiZodBody(sessionPenaltySchema)
  async penalty(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
    @Body(new ZodValidationPipe(sessionPenaltySchema)) body: SessionPenaltyInput,
  ) {
    await this.scope.pc(clubId, pcId);
    return this.sessions.addPenalty(pcId, body);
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

  /** Tarixi yo'q kompyuter o'chadi, tarixi borisi arxivlanadi: ro'yxatlardan yo'qoladi, hisobotlar o'zgarmaydi. */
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
    const booked = await this.prisma.booking.count({
      where: { pcId, status: BookingStatus.BOOKED },
    });
    if (booked > 0) {
      throw new ConflictException(
        `Kompyuterda ${booked} ta faol bron bor — avval ularni bekor qiling`,
      );
    }
    try {
      await this.prisma.pc.delete({ where: { id: pcId } });
    } catch (err) {
      const hasHistory =
        err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003';
      if (!hasHistory) throw err;
      await this.archive(pcId);
    }
    this.realtime.disconnectAgent(pcId);
  }

  private async archive(pcId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // Shu orada sessiya ochilgan bo'lishi mumkin — holat shart bilan tekshiriladi
      const { count } = await tx.pc.updateMany({
        where: { id: pcId, status: { not: PcStatus.IN_USE } },
        data: {
          archivedAt: new Date(),
          status: PcStatus.OFFLINE,
          agentKeyHash: null,
          mapX: null,
          mapY: null,
          plugDeviceId: null,
          plugSwitch: null,
        },
      });
      if (count !== 1) throw new ConflictException("Band kompyuterni o'chirib bo'lmaydi");
      await tx.camera.updateMany({ where: { relayPcId: pcId }, data: { relayPcId: null } });
    });
  }
}
