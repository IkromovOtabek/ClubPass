import { Global, Module } from '@nestjs/common';
import { RealtimeService } from '../realtime/realtime.service';
import { WalletModule } from '../wallet/wallet.module';
import { AdminGateway } from './admin.gateway';
import { AgentGateway } from './agent.gateway';
import { QrTokenService } from './qr-token.service';
import { SessionsController } from './sessions.controller';
import { SessionsService } from './sessions.service';

@Global()
@Module({
  imports: [WalletModule],
  controllers: [SessionsController],
  providers: [RealtimeService, QrTokenService, SessionsService, AgentGateway, AdminGateway],
  exports: [RealtimeService, SessionsService],
})
export class SessionsModule {}
