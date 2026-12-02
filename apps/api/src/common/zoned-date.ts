/** Vaqt mintaqasining berilgan paytdagi UTC'dan farqi (ms). */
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
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** Klub vaqt mintaqasidagi `YYYY-MM-DD` kunining boshlanishi (UTC Date). */
export function zonedDayStart(ymd: string, timeZone: string): Date {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - tzOffsetMs(guess, timeZone);
  // DST chegarasida offset o'zgargan bo'lishi mumkin — bir marta aniqlashtiramiz
  const second = guess - tzOffsetMs(t, timeZone);
  if (second !== t) t = second;
  return new Date(t);
}

/** `YYYY-MM-DD` dan keyingi kun (kalendar bo'yicha). */
export function nextDay(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** [from, to] kunlari oralig'i (to — kiradi) UTC chegaralarda. */
export function zonedRange(from: string, to: string, timeZone: string): { gte: Date; lt: Date } {
  return { gte: zonedDayStart(from, timeZone), lt: zonedDayStart(nextDay(to), timeZone) };
}
