import { Global, Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { CamerasController } from '../cameras/cameras.controller';
import { CamerasService } from '../cameras/cameras.service';
import { MediaAuthController } from '../cameras/media-auth.controller';
import { RemoteSessionsService } from '../glavniy/remote-sessions.service';
import { ClubScopeService } from '../clubs/club-scope.service';
import { PowerController } from '../power/power.controller';
import { SmartPlugService, TUYA_CLIENT } from '../power/smart-plug.service';
import { TuyaClient } from '../power/tuya.client';
import { LanService } from '../enrollment/lan.service';
import { ProgramsController } from '../programs/programs.controller';
import { ProgramsService } from '../programs/programs.service';
import { ScreenshotService } from '../programs/screenshot.service';
import { ScreenController } from '../programs/screen.controller';
import { ScreenViewService } from '../programs/screen-view.service';
import { GameScanService } from '../programs/game-scan.service';
import { AgentUpdateController } from '../programs/agent-update.controller';
import { AgentUpdateService } from '../programs/agent-update.service';
import { GameAutoImportService } from '../programs/game-auto-import.service';
import { RealtimeService } from '../realtime/realtime.service';
import { WalletModule } from '../wallet/wallet.module';
import { AccessCodesController } from './access-codes.controller';
import { AccessCodesService } from './access-codes.service';
import { AdminGateway } from './admin.gateway';
import { AgentGateway } from './agent.gateway';
import { PcPowerService } from './pc-power.service';
import { QrTokenService } from './qr-token.service';
import { SessionsController } from './sessions.controller';
import { SessionsService } from './sessions.service';

@Global()
@Module({
  imports: [WalletModule, BookingsModule],
  controllers: [
    SessionsController,
    AccessCodesController,
    ProgramsController,
    AgentUpdateController,
    CamerasController,
    MediaAuthController,
    PowerController,
    ScreenController,
  ],
  providers: [
    RealtimeService,
    QrTokenService,
    RemoteSessionsService,
    SessionsService,
    AccessCodesService,
    PcPowerService,
    AgentGateway,
    AdminGateway,
    LanService,
    ProgramsService,
    ScreenshotService,
    GameScanService,
    GameAutoImportService,
    AgentUpdateService,
    CamerasService,
    SmartPlugService,
    ScreenViewService,
    ClubScopeService,
    { provide: TUYA_CLIENT, useFactory: () => new TuyaClient() },
  ],
  exports: [
    RealtimeService,
    QrTokenService,
    RemoteSessionsService,
    SessionsService,
    PcPowerService,
    LanService,
    ProgramsService,
    AgentUpdateService,
  ],
})
export class SessionsModule {}
