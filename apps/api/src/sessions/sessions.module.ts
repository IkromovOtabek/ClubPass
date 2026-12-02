import { Global, Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { LanService } from '../enrollment/lan.service';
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
    LanService,
  ],
  exports: [RealtimeService, SessionsService, PcPowerService, LanService],
})
export class SessionsModule {}
