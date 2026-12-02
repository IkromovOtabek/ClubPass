/**
 * Ovozli xabarlar: qisqa signal + matnni o'qish (Web Speech API).
 * Brauzer/Windows'da o'zbek ovozi kamdan-kam bo'ladi — bo'lmasa turk ovozi tanlanadi (o'zbekcha lotin
 * matnni tushunarli o'qiydi), u ham bo'lmasa faqat signal chalinadi. Keyinroq tayyor mp3 yozuvlari
 * qo'shilsa, shu modul ichida almashtiriladi.
 */

import { getLocale } from '@/i18n';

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
