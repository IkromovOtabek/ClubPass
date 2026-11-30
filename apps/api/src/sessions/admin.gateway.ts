import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OnGatewayConnection, OnGatewayInit, WebSocketGateway } from '@nestjs/websockets';
import { WsNamespace } from '@clubpass/shared';
import type { Namespace, Socket } from 'socket.io';
import type { AdminJwtPayload } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { clubRoom, RealtimeService } from '../realtime/realtime.service';

/** Admin panel: `auth: { token }` (admin JWT). Xodim o'z klublari xonalariga qo'shiladi. */
@WebSocketGateway({ namespace: WsNamespace.Admin, cors: { origin: true } })
export class AdminGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(AdminGateway.name);

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  afterInit(ns: Namespace): void {
    this.realtime.bindAdminNamespace(ns);
  }

  async handleConnection(socket: Socket): Promise<void> {
    try {
      const token: unknown = socket.handshake.auth?.token;
      if (typeof token !== 'string') throw new Error("token yo'q");
      const payload = await this.jwt.verifyAsync<AdminJwtPayload>(token);
      if (payload.typ !== 'admin') throw new Error('typ');
      const staff = await this.prisma.staff.findMany({
        where: { userId: payload.sub },
        select: { clubId: true },
      });
      if (staff.length === 0) throw new Error('xodim emas');
      await socket.join(staff.map((s) => clubRoom(s.clubId)));
    } catch (err) {
      this.logger.warn('Admin WS rad etildi: ' + (err as Error).message);
      socket.disconnect(true);
    }
  }
}
