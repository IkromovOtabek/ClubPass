import { Module } from '@nestjs/common';
import { LocalModule } from '../local/local.module';
import { WalletModule } from '../wallet/wallet.module';
import { CloudLinkService } from './cloud-link.service';
import { CloudRelayService } from './cloud-relay.service';
import {
  CloudLinkController,
  ClubCloudLinkController,
  ClubGlavniyController,
  GlavniySyncController,
} from './glavniy.controller';
import { GlavniyService } from './glavniy.service';

/** Glavniy ↔ bulut. Bulutda GlavniyService, klub serverida CloudLinkService ishlaydi. */
@Module({
  imports: [LocalModule, WalletModule],
  controllers: [
    ClubGlavniyController,
    GlavniySyncController,
    CloudLinkController,
    ClubCloudLinkController,
  ],
  providers: [GlavniyService, CloudLinkService, CloudRelayService],
  exports: [GlavniyService, CloudRelayService],
})
export class GlavniyModule {}
