import { Injectable, Logger } from '@nestjs/common';
import {
  ServerToAdminEvent,
  type CameraStatusChangedPayload,
  type ScreenStatusChangedPayload,
  type ChatUpdatedPayload,
  type DesktopWakePayload,
  type EnrollmentChangedPayload,
  type LanUpdatedPayload,
  type OrderView,
  type PcHealthPayload,
  type PcStatusPayload,
  type ServerToAgentEventName,
  type SessionUpdatedPayload,
} from '@clubpass/shared';
import type { Namespace } from 'socket.io';

export const pcRoom = (pcId: string) => 'pc:' + pcId;
export const clubRoom = (clubId: string) => 'club:' + clubId;
export const desktopWakeRoom = (clubId: string) => 'desktop-wake:' + clubId;
export const adminUserRoom = (userId: string) => 'admin:' + userId;
/** Agent namespace'idagi klub xonasi (klub sozlamasini barcha agentlarga yuborish uchun) */
export const clubAgentsRoom = (clubId: string) => 'club-agents:' + clubId;

/**
 * WS'ga yozish va ulangan agentlar ro'yxati.
 * MVP: bitta API instansiyasi (ulanishlar xotirada). Ko'p instansiyada Redis adapter kerak bo'ladi.
 */
@Injectable()
export class RealtimeService {
  private readonly logger = new Logger(RealtimeService.name);
  private agentNs?: Namespace;
  private adminNs?: Namespace;
  adminAccessRevision = 0;
  /** pcId → socket.id */
  private readonly agents = new Map<string, string>();

  bindAgentNamespace(ns: Namespace): void {
    this.agentNs = ns;
  }

  bindAdminNamespace(ns: Namespace): void {
    this.adminNs = ns;
  }

  disconnectAdminUser(userId: string): void {
    this.adminAccessRevision++;
    this.adminNs?.in(adminUserRoom(userId)).disconnectSockets();
  }

  disconnectClubAdmins(clubId: string): void {
    this.adminAccessRevision++;
    this.adminNs?.in(clubRoom(clubId)).disconnectSockets();
  }

  /** Yangi ulanishni ro'yxatga oladi; shu PC'ning eski ulanishi bo'lsa — uni uzadi. */
  registerAgent(pcId: string, socketId: string): void {
    const prev = this.agents.get(pcId);
    if (prev && prev !== socketId) {
      this.logger.warn('PC ' + pcId + ' uchun ikkinchi ulanish — eskisi uziladi');
      this.agentNs?.sockets.get(prev)?.disconnect(true);
    }
    this.agents.set(pcId, socketId);
  }

  /** true — agar aynan shu socket hali ro'yxatda bo'lsa (va o'chirildi). */
  unregisterAgent(pcId: string, socketId: string): boolean {
    if (this.agents.get(pcId) !== socketId) return false;
    this.agents.delete(pcId);
    return true;
  }

  isAgentOnline(pcId: string): boolean {
    return this.agents.has(pcId);
  }

  onlinePcIds(): string[] {
    return [...this.agents.keys()];
  }

  hasWakeDesktop(clubId: string): boolean {
    return !!this.adminNs?.adapter.rooms.get(desktopWakeRoom(clubId))?.size;
  }

  /** Desktop faqat tanlangan klub uchun ulanadi. Birortasi yuborsa, qolganlarini kutmaymiz. */
  async wakeViaDesktop(payload: DesktopWakePayload): Promise<'sent' | 'unavailable' | 'failed'> {
    const ns = this.adminNs;
    const ids = ns?.adapter.rooms.get(desktopWakeRoom(payload.clubId));
    if (!ns || !ids?.size) return 'unavailable';
    const attempts = [...ids].map(async (id) => {
      const socket = ns.sockets.get(id);
      const sent: unknown = await socket
        ?.timeout(3000)
        .emitWithAck(ServerToAdminEvent.DesktopWake, payload);
      if (sent !== true) throw new Error('Desktop UDP yubormadi');
    });
    try {
      await Promise.any(attempts);
      return 'sent';
    } catch {
      return 'failed';
    }
  }

  disconnectAgent(pcId: string): void {
    const socketId = this.agents.get(pcId);
    if (socketId) this.agentNs?.sockets.get(socketId)?.disconnect(true);
  }

  toAgent(pcId: string, event: ServerToAgentEventName, payload?: unknown): void {
    this.agentNs?.to(pcRoom(pcId)).emit(event, payload ?? {});
  }

  toClubAgents(clubId: string, event: ServerToAgentEventName, payload?: unknown): void {
    this.agentNs?.to(clubAgentsRoom(clubId)).emit(event, payload ?? {});
  }

  pcStatus(payload: PcStatusPayload): void {
    this.adminNs?.to(clubRoom(payload.clubId)).emit(ServerToAdminEvent.PcStatus, payload);
  }

  pcHealth(payload: PcHealthPayload): void {
    this.adminNs?.to(clubRoom(payload.clubId)).emit(ServerToAdminEvent.PcHealth, payload);
  }

  orderUpdated(payload: OrderView): void {
    this.adminNs?.to(clubRoom(payload.clubId)).emit(ServerToAdminEvent.OrderUpdated, payload);
  }

  sessionUpdated(payload: SessionUpdatedPayload): void {
    this.adminNs?.to(clubRoom(payload.clubId)).emit(ServerToAdminEvent.SessionUpdated, payload);
  }

  /** Ulanish so'rovlari ro'yxati o'zgardi */
  enrollmentChanged(clubId: string): void {
    const payload: EnrollmentChangedPayload = { clubId };
    this.adminNs?.to(clubRoom(clubId)).emit(ServerToAdminEvent.PcEnrollment, payload);
  }

  lanUpdated(payload: LanUpdatedPayload): void {
    this.adminNs?.to(clubRoom(payload.clubId)).emit(ServerToAdminEvent.LanUpdated, payload);
  }

  chatUpdated(payload: ChatUpdatedPayload): void {
    this.adminNs?.to(clubRoom(payload.clubId)).emit(ServerToAdminEvent.ChatUpdated, payload);
  }

  cameraStatus(payload: CameraStatusChangedPayload): void {
    this.adminNs?.to(clubRoom(payload.clubId)).emit(ServerToAdminEvent.CameraStatus, payload);
  }

  screenStatus(payload: ScreenStatusChangedPayload): void {
    this.adminNs?.to(clubRoom(payload.clubId)).emit(ServerToAdminEvent.ScreenStatus, payload);
  }

  pcInfo(pcId: string, clubId: string): void {
    this.adminNs?.to(clubRoom(clubId)).emit(ServerToAdminEvent.PcInfo, { pcId, clubId });
  }
}
