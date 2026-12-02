import { Module } from '@nestjs/common';
import { ClubStatsService } from './club-stats.service';
import { PlatformController } from './platform.controller';

@Module({
  controllers: [PlatformController],
  providers: [ClubStatsService],
  exports: [ClubStatsService],
})
export class PlatformModule {}
