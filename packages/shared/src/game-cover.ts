/** Karta rasmi karta nisbatidan shuncha (ulush) farq qilsa — rasm butunligicha ko'rsatiladi */
export const GAME_COVER_FIT_TOLERANCE = 0.08;

/** O'yin rasmini yuklashning eng katta hajmi (API `MAX_GAME_ICON_UPLOAD_BYTES` bilan bir xil) */
export const MAX_GAME_ICON_UPLOAD_BYTES = 15 * 1024 * 1024;

/**
 * Karta rasmi qanday joylashtirilishini aniqlaydi: `false` — karta to'liq qoplanadi (cover),
 * `true` — rasm butunligicha ko'rinadi (contain), atrofi xira nusxa bilan to'ladi.
 */
export function gameCoverNeedsContain(cardRatio: number, imageRatio: number): boolean {
  if (!(cardRatio > 0) || !(imageRatio > 0)) return false;
  return Math.abs(imageRatio / cardRatio - 1) > GAME_COVER_FIT_TOLERANCE;
}
