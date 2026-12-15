import { HorizontalAlign, Jimp, JimpMime, ResizeStrategy, VerticalAlign, loadFont } from 'jimp';
import { SANS_32_WHITE, SANS_64_WHITE } from 'jimp/fonts';

// Rasm ishlovi sof JS (jimp): prod VPS protsessori (QEMU, SSE4'siz) native kutubxonalarni
// (sharp/libvips) yurgiza olmaydi — bu kod istalgan x86/ARM'da ishlaydi.

/** Neon muqova o'lchami (launcher kartasi tik, 2:3) */
export const GAME_COVER_MAX_W = 600;
export const GAME_COVER_MAX_H = 900;
/**
 * Yuklangan/topilgan rasm shu chegaradan katta bo'lsa kichraytiriladi — 2K/4K ekranda
 * (DPI 150–200%) ham karta xira ko'rinmasin.
 */
export const GAME_ICON_MAX_W = 1200;
export const GAME_ICON_MAX_H = 1800;
const GAME_ICON_JPEG_QUALITY = 92;
/** Yuklanadigan xom fayl chegarasi (telefon rasmi, GIF va h.k.) — saqlanadigani ancha kichik */
export const MAX_GAME_ICON_UPLOAD_BYTES = 15 * 1024 * 1024;
/** Juda katta o'lchamli rasm xotirani to'ldirmasin (piksellar soni) */
const MAX_INPUT_PIXELS = 40_000_000;

export interface Cover {
  data: Buffer;
  mime: 'image/jpeg' | 'image/webp';
}

function isWebp(buf: Buffer): boolean {
  return (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  );
}

/**
 * Istalgan rasmni (JPG, PNG, GIF, BMP, TIFF, ICO) launcher uchun yagona JPEG'ga aylantiradi:
 * Windows agenti (WPF) har qanday Windows'da qo'shimcha kodeksiz ochadi. WEBP o'zgarishsiz
 * saqlanadi (sof JS dekoderi yo'q; Windows 10+ va brauzerlar ochadi). O'qilmasa — null.
 */
export async function normalizeCover(input: Buffer): Promise<Cover | null> {
  if (isWebp(input)) return { data: input, mime: 'image/webp' };
  try {
    const img = await Jimp.read(input);
    if (img.bitmap.width * img.bitmap.height > MAX_INPUT_PIXELS) return null;
    if (img.bitmap.width > GAME_ICON_MAX_W || img.bitmap.height > GAME_ICON_MAX_H) {
      // Mitchell — tiniq, deyarli "halqa"siz (standart bilinear xiralashtiradi)
      img.scaleToFit({ w: GAME_ICON_MAX_W, h: GAME_ICON_MAX_H, mode: ResizeStrategy.MITCHELL });
    }
    // Shaffof joylar to'q fonga yotqiziladi (JPEG'da alfa yo'q)
    const out = new Jimp({ width: img.bitmap.width, height: img.bitmap.height, color: 0x0b1020ff });
    out.composite(img, 0, 0);
    const data = await out.getBuffer(JimpMime.jpeg, { quality: GAME_ICON_JPEG_QUALITY });
    return { data, mime: 'image/jpeg' };
  } catch {
    return null;
  }
}

/** Nomni qatorlarga bo'ladi (taxminiy kenglik bo'yicha), uzun so'zni kesadi */
export function wrapTitle(name: string, maxChars: number, maxLines: number): string[] {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const word = w.length > maxChars ? w.slice(0, maxChars - 1) + '…' : w;
    if (!line) line = word;
    else if ((line + ' ' + word).length <= maxChars) line += ' ' + word;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = (kept[maxLines - 1] ?? '').replace(/.?$/, '…');
    return kept;
  }
  return lines;
}

/** Nomdan barqaror rang (bir o'yin har doim bir xil muqova oladi) */
function hue(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

function hsl(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return '#' + f(0) + f(8) + f(4);
}

type Font = Awaited<ReturnType<typeof loadFont>>;
let fonts: Promise<{ big: Font; small: Font }> | null = null;
function loadFonts() {
  fonts ??= Promise.all([loadFont(SANS_64_WHITE), loadFont(SANS_32_WHITE)]).then(
    ([big, small]) => ({ big, small }),
  );
  return fonts;
}

/** Yumaloq to'rtburchak konturi (SVG path) */
function roundRect(x: number, y: number, w: number, h: number, r: number): string {
  return (
    `M${x + r} ${y} H${x + w - r} A${r} ${r} 0 0 1 ${x + w} ${y + r} V${y + h - r} ` +
    `A${r} ${r} 0 0 1 ${x + w - r} ${y + h} H${x + r} A${r} ${r} 0 0 1 ${x} ${y + h - r} ` +
    `V${y + r} A${r} ${r} 0 0 1 ${x + r} ${y} Z`
  );
}

/** Gamepad konturi (180×140 katakda), (x, y) ga siljitilgan */
function gamepadPath(x: number, y: number): string {
  const p = (px: number, py: number) => `${px + x} ${py + y}`;
  return (
    `M${p(40, 20)} L${p(140, 20)} C${p(170, 20)} ${p(180, 60)} ${p(180, 95)} ` +
    `C${p(180, 125)} ${p(165, 140)} ${p(150, 140)} C${p(135, 140)} ${p(125, 115)} ${p(110, 110)} ` +
    `L${p(70, 110)} C${p(55, 115)} ${p(45, 140)} ${p(30, 140)} C${p(15, 140)} ${p(0, 125)} ${p(0, 95)} ` +
    `C${p(0, 60)} ${p(10, 20)} ${p(40, 20)} Z`
  );
}

type Img = InstanceType<typeof Jimp>;

/**
 * Rasm topilmagan o'yin uchun neon muqova (JPEG 600×900): to'q gradient fon, nur sochuvchi ramka,
 * gamepad belgisi va o'rtada o'yin nomi (jimp ichidagi Open Sans — serverda shrift shart emas).
 */
export async function neonCover(name: string): Promise<Buffer> {
  const w = GAME_COVER_MAX_W;
  const h = GAME_COVER_MAX_H;
  const a = hue(name);
  const c1 = hsl(a, 0.9, 0.6);
  const c2 = hsl((a + 140) % 360, 0.85, 0.62);

  const img: Img = new Jimp({ width: w, height: h, color: 0x070b18ff });
  img.drawRect({
    x: 0,
    y: 0,
    w,
    h,
    fill: {
      type: 'linear',
      x1: 0,
      y1: 0,
      x2: w,
      y2: h,
      stops: [
        { offset: 0, color: '#070b18' },
        { offset: 0.55, color: hsl(a, 0.6, 0.12) },
        { offset: 1, color: '#05060d' },
      ],
    },
  });
  for (let i = 0; i < 12; i++) {
    img.drawLine({ x1: 0, y1: i * 80, x2: w, y2: i * 80 + 120, color: c1 + '1f', width: 1 });
  }

  const gx = w / 2 - 90;
  const gy = 170;
  const neon = (layer: Img, width: number) => {
    layer.drawPath({ path: roundRect(22, 22, w - 44, h - 44, 30), stroke: c1, strokeWidth: width });
    layer.drawPath({ path: gamepadPath(gx, gy), stroke: c1, strokeWidth: width + 4, join: 'round' });
    layer.drawLine({
      x1: gx + 45,
      y1: gy + 60,
      x2: gx + 45,
      y2: gy + 95,
      color: c1,
      width: width + 4,
      cap: 'round',
    });
    layer.drawLine({
      x1: gx + 28,
      y1: gy + 78,
      x2: gx + 62,
      y2: gy + 78,
      color: c1,
      width: width + 4,
      cap: 'round',
    });
    layer.drawEllipse({ cx: gx + 128, cy: gy + 65, rx: 7, ry: 7, fill: c2 });
    layer.drawEllipse({ cx: gx + 148, cy: gy + 88, rx: 7, ry: 7, fill: c2 });
    layer.drawRect({ x: w / 2 - 70, y: h - 120, w: 140, h: 6, radius: 3, fill: c2 });
  };
  // Nur: qalin chiziqlar xiralashtirilib ostiga, ustidan aniq chiziq
  const glow: Img = new Jimp({ width: w, height: h, color: 0x00000000 });
  neon(glow, 14);
  glow.blur(10);
  img.composite(glow, 0, 0);
  neon(img, 6);

  // Nom: 64px'ga sig'masa — 32px
  const { big, small } = await loadFonts();
  let lines = wrapTitle(name.toUpperCase(), 14, 3);
  let font = big;
  if (lines.some((l) => l.length > 13) || lines.length > 3) {
    lines = wrapTitle(name.toUpperCase(), 26, 5);
    font = small;
  }
  const text: Img = new Jimp({ width: w, height: 360, color: 0x00000000 });
  text.print({
    font,
    x: 40,
    y: 0,
    maxWidth: w - 80,
    maxHeight: 360,
    text: {
      text: lines.join('\n'),
      alignmentX: HorizontalAlign.CENTER,
      alignmentY: VerticalAlign.MIDDLE,
    },
  });
  const textGlow = text.clone().blur(6);
  img.composite(textGlow, 0, 400);
  img.composite(text, 0, 400);

  return img.getBuffer(JimpMime.jpeg, { quality: 88 });
}
