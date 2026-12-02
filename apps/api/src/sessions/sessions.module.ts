import { Global, Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { RealtimeService } from '../realtime/realtime.service';
import { WalletModule } from '../wallet/wallet.module';
import { AdminGateway } from './admin.gateway';
import { AgentGateway } from './agent.gateway';
import { PcPowerService } from './pc-power.service';
import { QrTokenService } from './qr-token.service';
import { SessionsController } from './sessions.controller';
import { SessionsService } from './sessions.service';

@Global()
@Module({
  imports: [WalletModule, BookingsModule],
  controllers: [SessionsController],
  providers: [
    RealtimeService,
    QrTokenService,
    SessionsService,
    PcPowerService,
    AgentGateway,
    AdminGateway,
  ],
  exports: [RealtimeService, SessionsService, PcPowerService],
})
export class SessionsModule {}
