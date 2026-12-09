/**
 * Ovozli xabarlar: qisqa signal + matnni o'qish (Web Speech API).
 * Brauzer/Windows'da o'zbek ovozi kamdan-kam bo'ladi — bo'lmasa turk ovozi tanlanadi (o'zbekcha lotin
 * matnni tushunarli o'qiydi), u ham bo'lmasa faqat signal chalinadi. Keyinroq tayyor mp3 yozuvlari
 * qo'shilsa, shu modul ichida almashtiriladi.
 */

import type { VoiceKind } from '@clubpass/shared';
import { getLocale } from '@/i18n';
import { getToken } from './api';

let audio: AudioContext | null = null;

/** Ikki tonli qisqa signal */
export function chime(): void {
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    void ctx.resume();
    [880, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ctx.currentTime + i * 0.18;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.35);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.4);
    });
  } catch {
    // AudioContext yo'q yoki bloklangan — jim
  }
}

function pickVoice(): SpeechSynthesisVoice | null {
  if (typeof speechSynthesis === 'undefined') return null;
  const voices = speechSynthesis.getVoices();
  if (getLocale() === 'ru') {
    return voices.find((v) => v.lang.toLowerCase().startsWith('ru')) ?? null;
  }
  return (
    voices.find((v) => v.lang.toLowerCase().startsWith('uz')) ??
    voices.find((v) => v.lang.toLowerCase().startsWith('tr')) ??
    null
  );
}

/** Signal chaladi va (ovoz topilsa) matnni o'qiydi. */
export function announce(text: string, opts: { volume?: number } = {}): void {
  chime();
  const voice = pickVoice();
  if (!voice) return;
  const u = new SpeechSynthesisUtterance(text);
  u.voice = voice;
  u.lang = voice.lang;
  u.rate = 0.95;
  u.volume = opts.volume ?? 1;
  // Signal tugashini kutib gapiradi
  setTimeout(() => speechSynthesis.speak(u), 450);
}

// --- UzbekVoice: server tayyorlagan o'zbekcha ovoz (`GET clubs/:clubId/voice/:kind`) ---

/** Server kaliti yo'q (404) yoki tarmoq xatosi — shu sahifa davomida brauzer ovozida qolamiz */
let voiceDisabled = false;
const voiceCache = new Map<string, Promise<string | null>>();
let queue: Promise<void> = Promise.resolve();
let queued = 0;
/** Bir vaqtda ko'p hodisa (masalan, server qayta ishga tushib hamma PC ulanganda) — ortig'i tashlanadi */
const MAX_QUEUE = 4;

function voiceUrl(clubId: string, kind: VoiceKind, n?: number): Promise<string | null> {
  const key = `${clubId}:${kind}:${n ?? ''}`;
  let p = voiceCache.get(key);
  if (!p) {
    const token = getToken();
    p = fetch(`/api/clubs/${clubId}/voice/${kind}` + (n ? `?n=${n}` : ''), {
      headers: token ? { Authorization: 'Bearer ' + token } : {},
    })
      .then(async (res) => {
        if (res.status === 404) voiceDisabled = true;
        if (!res.ok) return null;
        return URL.createObjectURL(await res.blob());
      })
      .catch(() => null);
    voiceCache.set(key, p);
    // Xato bo'lsa keyingi safar qayta urinish uchun keshdan chiqaramiz
    void p.then((u) => {
      if (!u) voiceCache.delete(key);
    });
  }
  return p;
}

function playUrl(url: string, volume: number): Promise<void> {
  return new Promise((resolve) => {
    const a = new Audio(url);
    a.volume = volume;
    a.onended = () => resolve();
    a.onerror = () => resolve();
    a.play().catch(() => resolve());
  });
}

/**
 * Hodisa ovozi: o'zbek tilida — UzbekVoice (server keshlagan audio), bo'lmasa yoki rus tilida —
 * `announce(fallbackText)`. Xabarlar navbat bilan, ustma-ust tushmaydi.
 */
export function announceEvent(
  clubId: string,
  kind: VoiceKind,
  n: number | undefined,
  fallbackText: string,
): void {
  if (queued >= MAX_QUEUE) return;
  queued++;
  queue = queue
    .then(async () => {
      const url = getLocale() === 'uz' && !voiceDisabled ? await voiceUrl(clubId, kind, n) : null;
      if (!url) {
        announce(fallbackText);
        await new Promise((r) => setTimeout(r, 2500));
        return;
      }
      chime();
      await new Promise((r) => setTimeout(r, 450));
      await playUrl(url, 1);
    })
    .finally(() => {
      queued--;
    });
}
