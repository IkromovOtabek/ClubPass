import { z } from 'zod';

// --- Klub yangiliklari ---

const newsFields = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(2000),
  /** Rasm havolasi (https); null — rasmsiz */
  imageUrl: z
    .url()
    .max(500)
    .refine((v) => v.startsWith('https://'), 'Rasm havolasi https bilan boshlansin')
    .nullable()
    .optional(),
  pinned: z.boolean().optional(),
  /** Shu paytgacha ko'rsatiladi; null — muddatsiz */
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
});
export const createNewsSchema = newsFields;
export type CreateNewsInput = z.infer<typeof createNewsSchema>;
export const updateNewsSchema = newsFields
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Kamida bitta maydon o'zgarishi kerak");
export type UpdateNewsInput = z.infer<typeof updateNewsSchema>;
