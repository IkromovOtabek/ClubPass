import { z } from 'zod';

/**
 * Admin panel ovozli xabarlari (UzbekVoice TTS). Matnni server tuzadi — ixtiyoriy matn qabul
 * qilinmaydi (pullik xizmat), iboralar soni cheklangan va Redis'da keshlanadi.
 */
export const VOICE_KINDS = ['order', 'call', 'pcOn', 'pcOff', 'timeOver', 'selfEnded'] as const;
export type VoiceKind = (typeof VOICE_KINDS)[number];
export const voiceKindSchema = z.enum(VOICE_KINDS);

export const voiceQuerySchema = z.object({
  /** PC raqami; `call` uchun ixtiyoriy (Telegram mijozi chaqirsa raqam yo'q) */
  n: z.coerce.number().int().min(1).max(9999).optional(),
});
export type VoiceQuery = z.infer<typeof voiceQuerySchema>;

/** O'zbekcha ibora. `n` yo'q bo'lsa — raqamsiz variant. */
export function voiceText(kind: VoiceKind, n?: number): string {
  const pc = n ? `${n}-kompyuter` : 'Kompyuter';
  switch (kind) {
    case 'order':
      return n ? `${n}-kompyuterdan yangi buyurtma` : 'Yangi buyurtma';
    case 'call':
      return n ? `${n}-kompyuter administratorni chaqirmoqda` : 'Mijoz administratorni chaqirmoqda';
    case 'pcOn':
      return `${pc} yoqildi`;
    case 'pcOff':
      return `${pc} o‘chdi`;
    case 'timeOver':
      return `${pc} vaqti tugadi`;
    case 'selfEnded':
      return `${pc} sessiyani o‘zi yakunladi`;
  }
}
