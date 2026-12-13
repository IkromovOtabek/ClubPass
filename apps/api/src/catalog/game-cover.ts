import sharp from 'sharp';

/** O'yin rasmi: launcher kartasi tik (2:3); kattaroq rasm shu chegaraga kichraytiriladi */
export const GAME_COVER_MAX_W = 600;
export const GAME_COVER_MAX_H = 900;
/** Yuklanadigan xom fayl chegarasi (telefon rasmi, GIF va h.k.) — saqlanadigani ancha kichik */
export const MAX_GAME_ICON_UPLOAD_BYTES = 15 * 1024 * 1024;

/**
 * Istalgan rasm formatini (JPG, PNG, WEBP, GIF, BMP, TIFF, AVIF, SVG) launcher uchun yagona
 * JPEG'ga aylantiradi: Windows agenti (WPF) har qanday Windows'da qo'shimcha kodeksiz ochadi.
 * Rasm o'qilmasa — null (400 beriladi). Shaffof joylar to'q fonga yotqiziladi.
 */
export async function normalizeCover(input: Buffer): Promise<Buffer | null> {
  try {
    return await sharp(input, { animated: false, limitInputPixels: 40_000_000 })
      .rotate()
      .resize(GAME_COVER_MAX_W, GAME_COVER_MAX_H, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#0b1020' })
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer();
  } catch {
    return null;
  }
}

function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) =>
    c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '&' ? '&amp;' : c === "'" ? '&apos;' : '&quot;',
  );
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

/**
 * Rasm topilmagan o'yin uchun neon muqova (SVG → JPEG). Nom katta harflar bilan o'rtada,
 * neon ramka va gamepad belgisi. Serverda biror sans-serif shrift bo'lishi kerak (fontconfig).
 */
export async function neonCover(name: string): Promise<Buffer> {
  const w = GAME_COVER_MAX_W;
  const h = GAME_COVER_MAX_H;
  const a = hue(name);
  const c1 = `hsl(${a},90%,60%)`;
  const c2 = `hsl(${(a + 140) % 360},85%,62%)`;
  const lines = wrapTitle(name.toUpperCase(), 16, 4);
  // Eng uzun qator ramkaga sig'adigan shrift o'lchami (katta harf ~0.66em)
  const longest = Math.max(...lines.map((l) => l.length), 1);
  const size = Math.max(36, Math.min(76, Math.floor(520 / (longest * 0.66))));
  const startY = 560 - ((lines.length - 1) * size * 1.1) / 2;
  const text = lines
    .map(
      (l, i) =>
        `<text x="${w / 2}" y="${Math.round(startY + i * size * 1.1)}" text-anchor="middle" ` +
        `font-family="Segoe UI, DejaVu Sans, Liberation Sans, Arial, sans-serif" font-weight="900" ` +
        `font-size="${size}" fill="#ffffff" filter="url(#glow)">${escapeXml(l)}</text>`,
    )
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#070b18"/>
      <stop offset="0.55" stop-color="hsl(${a},60%,12%)"/>
      <stop offset="1" stop-color="#05060d"/>
    </linearGradient>
    <linearGradient id="edge" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${c1}"/>
      <stop offset="1" stop-color="${c2}"/>
    </linearGradient>
    <filter id="glow" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="6" result="b"/>
      <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <g opacity="0.12" stroke="${c1}" stroke-width="1">
    ${Array.from({ length: 12 }, (_, i) => `<line x1="0" y1="${i * 80}" x2="${w}" y2="${i * 80 + 120}"/>`).join('')}
  </g>
  <rect x="22" y="22" width="${w - 44}" height="${h - 44}" rx="30" fill="none" stroke="url(#edge)" stroke-width="6" filter="url(#glow)"/>
  <g transform="translate(${w / 2 - 90},170)" fill="none" stroke="${c1}" stroke-width="10" stroke-linecap="round" filter="url(#glow)">
    <path d="M40 20 H140 C170 20 180 60 180 95 C180 125 165 140 150 140 C135 140 125 115 110 110 H70 C55 115 45 140 30 140 C15 140 0 125 0 95 C0 60 10 20 40 20 Z"/>
    <line x1="45" y1="60" x2="45" y2="95"/><line x1="28" y1="78" x2="62" y2="78"/>
    <circle cx="128" cy="65" r="6" fill="${c2}" stroke="${c2}"/><circle cx="148" cy="88" r="6" fill="${c2}" stroke="${c2}"/>
  </g>
  ${text}
  <rect x="${w / 2 - 70}" y="${h - 120}" width="140" height="6" rx="3" fill="url(#edge)" filter="url(#glow)"/>
</svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
}
