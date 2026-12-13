import { z } from 'zod';

/**
 * Kompyuter ekranini jonli ko'rish va boshqarish. Oqim kameralar bilan bir xil yo'ldan:
 * agent (Shell, foydalanuvchi sessiyasida) ffmpeg bilan ekranni H.264 qilib MediaMTX'ga
 * (`scr/<pcId>`) uzatadi, panel WebRTC (WHEP) bilan ko'radi. Boshqarish — admin WS `screen.input`
 * hodisalari agentga `pc.input` bo'lib boradi (faqat boshqaruv ijarasi egasidan).
 */

/** Agent oqimni shuncha vaqt ushlaydi; panel keepalive bilan uzaytiradi */
export const SCREEN_STREAM_LEASE_SEC = 30;
/** Panel keepalive oralig'i */
export const SCREEN_KEEPALIVE_SEC = 10;
/** Panelning media server (read) tokeni */
export const SCREEN_VIEW_TOKEN_TTL_SEC = 300;
export const SCREEN_DEFAULT_FPS = 15;
/** Oqim kengligi chegarasi (piksel; balandlik nisbat bo'yicha) */
export const SCREEN_DEFAULT_MAX_WIDTH = 1600;
/** Bitta `screen.input` paketidagi hodisalar */
export const SCREEN_INPUT_MAX_EVENTS = 64;

export function screenMediaPath(pcId: string): string {
  return 'scr/' + pcId;
}

export const screenWatchSchema = z.object({
  /** true — sichqoncha va klaviatura bilan boshqarish (aks holda faqat ko'rish) */
  control: z.boolean().default(false),
  /** Nima uchun (audit'ga tushadi) */
  reason: z.string().trim().min(3).max(200),
});
export type ScreenWatchInput = z.input<typeof screenWatchSchema>;

export interface ScreenWatchResult {
  pcId: string;
  path: string;
  /** Media server read tokeni */
  token: string;
  whepUrl: string;
  leaseSec: number;
  control: boolean;
}

export const SCREEN_STATES = ['starting', 'live', 'stopped', 'error'] as const;
export type ScreenState = (typeof SCREEN_STATES)[number];

/** Server → agent: oqimni boshlash yoki ijarani uzaytirish */
export const pcScreenStreamSchema = z.object({
  publishUrl: z.string().max(500),
  leaseSec: z.number().int().min(5).max(300),
  fps: z.number().int().min(1).max(30),
  maxWidth: z.number().int().min(320).max(3840),
  /** Boshqarish ruxsati (agent `pc.input`ni faqat shunda bajaradi) va ekrandagi belgi matni */
  control: z.boolean(),
});
export type PcScreenStreamPayload = z.infer<typeof pcScreenStreamSchema>;

/** Agent → server: oqim holati */
export const agentScreenStatusSchema = z.object({
  state: z.enum(SCREEN_STATES),
  error: z.string().max(60).nullish(),
  message: z.string().max(300).nullish(),
});
export type AgentScreenStatusPayload = z.infer<typeof agentScreenStatusSchema>;

const coord = z.number().min(0).max(1);
/** Sichqoncha tugmasi: 0 chap, 1 o'rta, 2 o'ng (DOM MouseEvent.button) */
const button = z.number().int().min(0).max(2);

/**
 * Kiritish hodisasi. Koordinatalar ekranga nisbatan 0..1 (agent o'z o'lchamiga o'giradi).
 * Klaviatura — DOM `KeyboardEvent.code` (KeyA, Enter, ShiftLeft …), agent Windows VK'ga moslaydi.
 */
export const screenInputEventSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('move'), x: coord, y: coord }),
  z.object({ t: z.literal('down'), x: coord, y: coord, b: button }),
  z.object({ t: z.literal('up'), x: coord, y: coord, b: button }),
  /** dy: +1 pastga, -1 yuqoriga (bir "tish") */
  z.object({ t: z.literal('wheel'), dy: z.number().int().min(-20).max(20) }),
  z.object({
    t: z.literal('key'),
    code: z.string().regex(/^[A-Za-z0-9]{1,24}$/),
    down: z.boolean(),
  }),
]);
export type ScreenInputEvent = z.infer<typeof screenInputEventSchema>;

/** Admin WS → server */
export const screenInputSchema = z.object({
  pcId: z.uuid(),
  events: z.array(screenInputEventSchema).min(1).max(SCREEN_INPUT_MAX_EVENTS),
});
export type ScreenInputPayload = z.infer<typeof screenInputSchema>;

/** Server → agent */
export const pcInputSchema = z.object({
  events: z.array(screenInputEventSchema).min(1).max(SCREEN_INPUT_MAX_EVENTS),
});
export type PcInputPayload = z.infer<typeof pcInputSchema>;

/** Server → admin: oqim holati */
export interface ScreenStatusChangedPayload {
  clubId: string;
  pcId: string;
  state: ScreenState;
  error?: string | null;
  message?: string | null;
}
