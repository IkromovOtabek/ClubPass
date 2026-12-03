import { Global, Module } from '@nestjs/common';
import { ClubChatController, MeChatController } from './chat.controller';
import { ChatService } from './chat.service';

/** Global: agent gateway kompyuterdan kelgan xabarlarni yozadi */
@Global()
@Module({
  controllers: [MeChatController, ClubChatController],
  providers: [ChatService],
  exports: [ChatService],
})
export class ChatModule {}
