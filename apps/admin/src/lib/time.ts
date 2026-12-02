/** Sutka boshidan daqiqa → "HH:MM" (null — bo'sh satr) */
export function minToHhmm(m: number | null): string {
  if (m === null) return '';
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
}

/** "HH:MM" → sutka boshidan daqiqa; noto'g'ri bo'lsa null */
export function hhmmToMin(v: string): number | null {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(v.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
