import { z } from 'zod';

// --- Mijoz ↔ xodim chati ---

/** Bir suhbatda mijozdan daqiqasiga ko'pi bilan shuncha xabar */
export const CHAT_MAX_PER_MINUTE = 10;

export const chatBodySchema = z.object({ body: z.string().trim().min(1).max(1000) });
export type ChatBodyInput = z.infer<typeof chatBodySchema>;

export const ChatSenderValues = ['CUSTOMER', 'STAFF'] as const;
export const chatMessageViewSchema = z.object({
  id: z.uuid(),
  sender: z.enum(ChatSenderValues),
  body: z.string(),
  isCall: z.boolean(),
  createdAt: z.string(),
});
export type ChatMessageView = z.infer<typeof chatMessageViewSchema>;
