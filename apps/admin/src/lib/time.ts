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

/** Vaqt mintaqasining berilgan UTC paytdagi farqi, ms */
function tzOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return asUtc - Math.floor(utcMs / 60_000) * 60_000;
}

/** Klub vaqtidagi "YYYY-MM-DD" + "HH:MM" → ISO (UTC) */
export function zonedToIso(ymd: string, hhmm: string, timeZone: string): string {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  const [h, min] = hhmm.split(':').map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, h, min);
  return new Date(guess - tzOffsetMs(guess, timeZone)).toISOString();
}

/** Klub vaqtida "HH:MM" */
export function clubHm(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('ru-RU', { timeZone, hour: '2-digit', minute: '2-digit' }).format(
    new Date(iso),
  );
}

/** Klub vaqtida bugungi kun "YYYY-MM-DD" (+days) */
export function clubDay(timeZone: string, days = 0): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(
    new Date(Date.now() + days * 86_400_000),
  );
}
