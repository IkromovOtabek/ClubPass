import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { ChatSender, SessionStatus, type ChatMessage } from '@prisma/client';
import {
  CHAT_MAX_PER_MINUTE,
  ServerToAgentEvent,
  clubAccessState,
  isClubUsable,
  type ChatMessageView,
} from '@clubpass/shared';
import { ClockService } from '../infra/infra.module';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';

const MIN_MS = 60_000;

export function toMessageView(m: ChatMessage): ChatMessageView {
  return {
    id: m.id,
    sender: m.sender,
    body: m.body,
    isCall: m.isCall,
    createdAt: m.createdAt.toISOString(),
  };
}

/**
 * Mijoz ↔ klub xodimi chati. Suhbat (thread): Telegram mijozi uchun (klub, mijoz), naqd/anonim
 * kompyuter uchun (klub, PC). Kompyuterdagi hamyon sessiyasi mijozning o'z suhbatiga yozadi.
 * Xodim javobi: mijoz o'tirgan kompyuterga (`chat.message`) va Telegram bot orqali.
 */
@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly realtime: RealtimeService,
    private readonly notifications: NotificationsService,
  ) {}

  // ------------------------------------------------------------------ Mijoz

  /** Mini App'dan: faol klubga yozish */
  async sendFromUser(userId: string, clubId: string, body: string) {
    const club = await this.prisma.club.findUnique({
      where: { id: clubId },
      select: { status: true, trialEndsAt: true },
    });
    if (!club || !isClubUsable(clubAccessState(club, this.clock.now()))) {
      throw new NotFoundException('Klub topilmadi');
    }
    const thread = await this.threadFor({ clubId, userId });
    return toMessageView(await this.customerMessage(thread.id, clubId, body, false, null));
  }

  /**
   * Kompyuterdan: hamyon sessiyasi bo'lsa — mijoz suhbati, aks holda shu PC suhbati.
   * `isCall` — "Administratorni chaqirish" (matnsiz bo'lishi mumkin).
   */
  async sendFromPc(pcId: string, body: string, isCall: boolean) {
    const { clubId, userId } = await this.pcContext(pcId);
    const thread = await this.threadFor(userId ? { clubId, userId } : { clubId, pcId });
    await this.customerMessage(thread.id, clubId, body, isCall, pcId);
    return this.history(thread.id);
  }

  /** Kompyuter suhbati tarixi (oxirgi 30) */
  async historyForPc(pcId: string) {
    const { clubId, userId } = await this.pcContext(pcId);
    const thread = await this.prisma.chatThread.findFirst({
      where: userId ? { clubId, userId } : { clubId, pcId },
    });
    if (!thread) return [];
    await this.prisma.chatThread.update({
      where: { id: thread.id },
      data: { customerUnread: 0 },
    });
    return this.history(thread.id);
  }

  /** Mini App: suhbatlarim (klub nomi, oxirgi xabar, o'qilmaganlar) */
  async threadsForUser(userId: string) {
    const threads = await this.prisma.chatThread.findMany({
      where: { userId },
      orderBy: { lastMessageAt: 'desc' },
      include: {
        club: { select: { name: true } },
        messages: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    return threads.map((t) => ({
      clubId: t.clubId,
      clubName: t.club.name,
      unread: t.customerUnread,
      lastMessageAt: t.lastMessageAt.toISOString(),
      last: t.messages[0] ? toMessageView(t.messages[0]) : null,
    }));
  }

  /** Mini App: klub bilan suhbat (o'qildi deb belgilanadi) */
  async messagesForUser(userId: string, clubId: string) {
    const thread = await this.prisma.chatThread.findFirst({ where: { clubId, userId } });
    if (!thread) return [];
    await this.prisma.chatThread.update({
      where: { id: thread.id },
      data: { customerUnread: 0 },
    });
    return this.history(thread.id, 100);
  }

  // ------------------------------------------------------------------ Xodim

  async threadsForClub(clubId: string) {
    const threads = await this.prisma.chatThread.findMany({
      where: { clubId },
      orderBy: { lastMessageAt: 'desc' },
      take: 100,
      include: {
        user: { select: { id: true, firstName: true, phone: true } },
        pc: { select: { id: true, number: true } },
        messages: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    return threads.map((t) => ({
      id: t.id,
      user: t.user,
      pc: t.pc,
      unread: t.staffUnread,
      lastMessageAt: t.lastMessageAt.toISOString(),
      last: t.messages[0] ? toMessageView(t.messages[0]) : null,
    }));
  }

  async messagesForStaff(clubId: string, threadId: string) {
    await this.ownThread(clubId, threadId);
    await this.prisma.chatThread.update({ where: { id: threadId }, data: { staffUnread: 0 } });
    return this.history(threadId, 200);
  }

  async reply(clubId: string, threadId: string, staffUserId: string, body: string) {
    const thread = await this.ownThread(clubId, threadId);
    const now = this.clock.now();
    const msg = await this.prisma.$transaction(async (tx) => {
      const m = await tx.chatMessage.create({
        data: { threadId, sender: ChatSender.STAFF, staffId: staffUserId, body, createdAt: now },
      });
      await tx.chatThread.update({
        where: { id: threadId },
        data: { lastMessageAt: now, customerUnread: { increment: 1 }, staffUnread: 0 },
      });
      return m;
    });
    const view = toMessageView(msg);
    // Mijoz kompyuterda o'tirgan bo'lsa — ekraniga
    const pcIds = await this.pcsOfThread(thread);
    for (const pcId of pcIds) this.realtime.toAgent(pcId, ServerToAgentEvent.ChatMessage, view);
    // Telegram mijoziga bot orqali
    if (thread.userId) void this.notifications.chatReply(thread.userId, clubId, body);
    this.realtime.chatUpdated({ clubId, threadId, isCall: false });
    return view;
  }

  // ------------------------------------------------------------------ Yordamchi

  private async customerMessage(
    threadId: string,
    clubId: string,
    body: string,
    isCall: boolean,
    pcId: string | null,
  ) {
    const now = this.clock.now();
    const recent = await this.prisma.chatMessage.count({
      where: {
        threadId,
        sender: ChatSender.CUSTOMER,
        createdAt: { gte: new Date(now.getTime() - MIN_MS) },
      },
    });
    if (recent >= CHAT_MAX_PER_MINUTE) {
      throw new HttpException("Juda ko'p xabar — biroz kuting", HttpStatus.TOO_MANY_REQUESTS);
    }
    const msg = await this.prisma.$transaction(async (tx) => {
      const m = await tx.chatMessage.create({
        data: { threadId, sender: ChatSender.CUSTOMER, body, isCall, pcId, createdAt: now },
      });
      await tx.chatThread.update({
        where: { id: threadId },
        data: { lastMessageAt: now, staffUnread: { increment: 1 } },
      });
      return m;
    });
    // Chaqiruvda PC raqami — admin ovozli xabarida "5-kompyuter chaqirmoqda"
    const pcNumber =
      isCall && pcId
        ? ((await this.prisma.pc.findUnique({ where: { id: pcId }, select: { number: true } }))
            ?.number ?? null)
        : null;
    this.realtime.chatUpdated({ clubId, threadId, isCall, pcNumber });
    return msg;
  }

  private async threadFor(key: { clubId: string; userId?: string; pcId?: string }) {
    const where = key.userId
      ? { clubId: key.clubId, userId: key.userId }
      : { clubId: key.clubId, pcId: key.pcId! };
    const existing = await this.prisma.chatThread.findFirst({ where });
    if (existing) return existing;
    try {
      return await this.prisma.chatThread.create({
        data: { ...where, lastMessageAt: this.clock.now() },
      });
    } catch {
      // Parallel so'rov yaratib qo'ygan bo'lishi mumkin (unique)
      return this.prisma.chatThread.findFirstOrThrow({ where });
    }
  }

  private async pcContext(pcId: string) {
    const pc = await this.prisma.pc.findUniqueOrThrow({
      where: { id: pcId },
      select: {
        clubId: true,
        sessions: {
          where: { status: SessionStatus.ACTIVE },
          select: { userId: true },
          take: 1,
        },
      },
    });
    return { clubId: pc.clubId, userId: pc.sessions[0]?.userId ?? null };
  }

  /** Suhbat egasi hozir o'tirgan kompyuter(lar) */
  private async pcsOfThread(thread: {
    clubId: string;
    userId: string | null;
    pcId: string | null;
  }) {
    if (thread.pcId) return [thread.pcId];
    if (!thread.userId) return [];
    const active = await this.prisma.session.findMany({
      where: { userId: thread.userId, clubId: thread.clubId, status: SessionStatus.ACTIVE },
      select: { pcId: true },
    });
    return active.map((s) => s.pcId);
  }

  private history(threadId: string, take = 30) {
    return this.prisma.chatMessage
      .findMany({ where: { threadId }, orderBy: { createdAt: 'desc' }, take })
      .then((rows) => rows.reverse().map(toMessageView));
  }

  private async ownThread(clubId: string, threadId: string) {
    const t = await this.prisma.chatThread.findFirst({ where: { id: threadId, clubId } });
    if (!t) throw new NotFoundException('Suhbat topilmadi');
    return t;
  }
}
