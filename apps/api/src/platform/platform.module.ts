import { Module } from '@nestjs/common';
import { LocalModule } from '../local/local.module';
import { ClubStatsService } from './club-stats.service';
import { PlatformInsightsController } from './platform-insights.controller';
import { PlatformInsightsService } from './platform-insights.service';
import { PlatformController } from './platform.controller';

@Module({
  imports: [LocalModule],
  controllers: [PlatformController, PlatformInsightsController],
  providers: [ClubStatsService, PlatformInsightsService],
  exports: [ClubStatsService],
})
export class PlatformModule {}
