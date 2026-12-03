import { Global, Module } from '@nestjs/common';
import { ClubNewsController, MeNewsController } from './news.controller';
import { NewsService } from './news.service';

/** Global: agent katalogi yangiliklarni qo'shadi */
@Global()
@Module({
  controllers: [ClubNewsController, MeNewsController],
  providers: [NewsService],
  exports: [NewsService],
})
export class NewsModule {}
