import { Module } from '@nestjs/common';
import { ClubScopeService } from './club-scope.service';
import { ClubsController } from './clubs.controller';
import { PcsController } from './pcs.controller';
import { TariffsController } from './tariffs.controller';
import { ZonesController } from './zones.controller';

/** Klub va uning ichki obyektlari: zonalar, tariflar, kompyuterlar. */
@Module({
  controllers: [ClubsController, ZonesController, TariffsController, PcsController],
  providers: [ClubScopeService],
})
export class ClubsModule {}
