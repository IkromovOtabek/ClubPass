import { Module } from '@nestjs/common';
import { GlavniyModule } from '../glavniy/glavniy.module';
import { LocalModule } from '../local/local.module';
import { ClubStatsService } from './club-stats.service';
import { PlatformInsightsController } from './platform-insights.controller';
import { PlatformInsightsService } from './platform-insights.service';
import { PlatformController } from './platform.controller';

@Module({
  imports: [LocalModule, GlavniyModule],
  controllers: [PlatformController, PlatformInsightsController],
  providers: [ClubStatsService, PlatformInsightsService],
  exports: [ClubStatsService],
})
export class PlatformModule {}
