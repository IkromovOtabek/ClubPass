import { Module } from '@nestjs/common';
import { ClubListingController, PublicClubsController } from './listing.controller';
import { ListingService } from './listing.service';

/** Mobil katalog: klub joylashuvi va xaritadan qidiruv. */
@Module({
  controllers: [ClubListingController, PublicClubsController],
  providers: [ListingService],
})
export class ListingModule {}
