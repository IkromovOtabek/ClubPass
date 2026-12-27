import { Module } from '@nestjs/common';
import { LocalModule } from '../local/local.module';
import { CloudLinkService } from './cloud-link.service';
import {
  CloudLinkController,
  ClubCloudLinkController,
  ClubGlavniyController,
  GlavniySyncController,
} from './glavniy.controller';
import { GlavniyService } from './glavniy.service';

/** Glavniy ↔ bulut. Bulutda GlavniyService, klub serverida CloudLinkService ishlaydi. */
@Module({
  imports: [LocalModule],
  controllers: [
    ClubGlavniyController,
    GlavniySyncController,
    CloudLinkController,
    ClubCloudLinkController,
  ],
  providers: [GlavniyService, CloudLinkService],
})
export class GlavniyModule {}
