import { Module } from '@nestjs/common';
import { PlatformModule } from '../platform/platform.module';
import { AgentPairingController } from './agent-pairing.controller';
import { AgentPairingService } from './agent-pairing.service';
import { ClubAssetsController } from './club-assets.controller';
import { ClubScopeService } from './club-scope.service';
import { ClubsController } from './clubs.controller';
import { PcsController } from './pcs.controller';
import { StaffController } from './staff.controller';
import { PackagesController } from './packages.controller';
import { TariffsController } from './tariffs.controller';
import { ZonesController } from './zones.controller';

/** Klub va uning ichki obyektlari: zonalar, tariflar, kompyuterlar. */
@Module({
  imports: [PlatformModule],
  controllers: [
    ClubsController,
    ZonesController,
    TariffsController,
    PackagesController,
    PcsController,
    AgentPairingController,
    StaffController,
    ClubAssetsController,
  ],
  providers: [ClubScopeService, AgentPairingService],
})
export class ClubsModule {}
