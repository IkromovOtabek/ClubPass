import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { AdminToServerEvent, WsNamespace, screenInputSchema } from '@clubpass/shared';
import type { Namespace, Socket } from 'socket.io';
import { AdminTokensService } from '../auth/admin-tokens.service';
import { clubStaffAccessError, clubStaffAccessSelect } from '../auth/guards/club-roles.guard';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { ScreenViewService } from '../programs/screen-view.service';
import {
  adminUserRoom,
  clubRoom,
  desktopWakeRoom,
  RealtimeService,
} from '../realtime/realtime.service';

/** Admin panel: `auth: { token }` (admin JWT). Xodim o'z klublari xonalariga qo'shiladi. */
@WebSocketGateway({ namespace: WsNamespace.Admin, cors: { origin: true } })
export class AdminGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(AdminGateway.name);

  constructor(
    private readonly tokens: AdminTokensService,
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly clock: ClockService,
    private readonly screen: ScreenViewService,
  ) {}

  afterInit(ns: Namespace): void {
    this.realtime.bindAdminNamespace(ns);
    ns.use((socket, next) => {
      void this.authorize(socket).then(
        () => next(),
        () => next(new Error('ADMIN_WS_FORBIDDEN')),
      );
    });
  }

  private async authorize(socket: Socket) {
    const revision = this.realtime.adminAccessRevision;
    const token: unknown = socket.handshake.auth?.token;
    if (typeof token !== 'string') throw new Error('Token talab qilinadi');
    const payload = await this.tokens.verify(token);
    const staff = await this.prisma.staff.findMany({
      where: { userId: payload.sub },
      select: { ...clubStaffAccessSelect, clubId: true },
    });
    const now = this.clock.now();
    const allowed = staff.filter((membership) => !clubStaffAccessError(membership, now));
    if (!allowed.length) throw new Error("Bu klub uchun ruxsat yo'q");
    let validFor = payload.exp * 1000 - Date.now();
    for (const { club } of allowed) {
      if (club.status === 'TRIAL' && club.trialEndsAt) {
        validFor = Math.min(validFor, club.trialEndsAt.getTime() - now.getTime());
      }
    }
    if (validFor <= 0) throw new Error('Kirish muddati tugagan');
    const rooms = allowed.map((s) => clubRoom(s.clubId));
    const wakeClub: unknown = socket.handshake.auth?.desktopWakeClubId;
    if (typeof wakeClub === 'string' && allowed.some((s) => s.clubId === wakeClub)) {
      rooms.push(desktopWakeRoom(wakeClub));
    }
    socket.data.authorization = { userId: payload.sub, rooms, validFor, revision };
  }

  async handleConnection(socket: Socket): Promise<void> {
    try {
      const authorization = socket.data.authorization as {
        userId: string;
        rooms: string[];
        validFor: number;
        revision: number;
      };
      if (authorization.revision !== this.realtime.adminAccessRevision) {
        socket.disconnect();
        return;
      }
      const expiry = setTimeout(
        () => socket.disconnect(),
        Math.min(authorization.validFor, 2_147_483_647),
      );
      expiry.unref();
      socket.once('disconnect', () => clearTimeout(expiry));
      await socket.join([adminUserRoom(authorization.userId), ...authorization.rooms]);
    } catch (err) {
      this.logger.warn('Admin WS rad etildi: ' + (err as Error).message);
      socket.disconnect();
    }
  }

  /**
   * Masofadan boshqarish: sichqoncha/klaviatura. Rol va klub HTTP `screen/watch`da tekshirilgan —
   * bu yerda faqat shu xodim boshqaruv ijarasi egasimi (Redis) tekshiriladi.
   */
  @SubscribeMessage(AdminToServerEvent.ScreenInput)
  async screenInput(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const auth = socket.data.authorization as { userId: string; revision: number } | undefined;
    if (!auth || auth.revision !== this.realtime.adminAccessRevision) return { ok: false };
    const parsed = screenInputSchema.safeParse(body);
    if (!parsed.success) return { ok: false };
    return { ok: await this.screen.input(parsed.data.pcId, auth.userId, parsed.data.events) };
  }
}
