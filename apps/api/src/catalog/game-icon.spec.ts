import { cleanGameTitle, steamNameMatches } from './game-icon.service';
import { newGamesFrom } from '../programs/game-auto-import.service';
import { Jimp, JimpMime } from 'jimp';
import { GAME_ICON_MAX_H, GAME_ICON_MAX_W, normalizeCover, wrapTitle } from './game-cover';

describe("O'yin rasmi — Steam nomini moslash", () => {
  it('izoh va versiya tashlanadi', () => {
    expect(cleanGameTitle('Counter-Strike 1.6 (Infinity)')).toBe('Counter-Strike');
    expect(cleanGameTitle('WarCraft III: Frozen Throne 1.24')).toBe('WarCraft III: Frozen Throne');
    expect(cleanGameTitle('Far Cry 4')).toBe('Far Cry 4');
  });

  it('teng yoki yaqin nom mos, boshqa o‘yin emas', () => {
    expect(steamNameMatches('Counter-Strike', 'Counter-Strike')).toBe(true);
    expect(steamNameMatches('Grand Theft Auto V', 'Grand Theft Auto V Legacy')).toBe(true);
    expect(steamNameMatches('Far Cry', 'Far Cry 2: Fortune’s Edition')).toBe(false);
    expect(steamNameMatches('Dota 2', 'Dota Underlords')).toBe(false);
    expect(steamNameMatches('Counter-Strike', 'Counter-Strike 2')).toBe(false);
    expect(steamNameMatches('Assassin’s Creed', 'Assassin’s Creed II')).toBe(false);
    expect(steamNameMatches('Need for Speed: Most Wanted', 'Need for Speed Most Wanted 2005')).toBe(true);
  });

  it('uzun nom qatorlarga bo‘linadi', () => {
    expect(wrapTitle('COUNTER-STRIKE 1.6 (INFINITY)', 16, 4)).toEqual(['COUNTER-STRIKE', '1.6 (INFINITY)']);
  });
});

describe('Avto-katalog — yangi o‘yinlarni ajratish', () => {
  it('nomi yoki yo‘li bor o‘yin qayta qo‘shilmaydi', () => {
    const fresh = newGamesFrom(
      [
        { name: 'Dota 2', exePath: 'C:\\Steam\\dota2.exe' },
        { name: 'CS 2', exePath: 'c:\\games\\cs2.exe' },
        { name: 'Ballance', exePath: 'D:\\games\\Ballance\\Ballance.exe' },
        { name: 'ballance', exePath: 'E:\\Ballance.exe' },
      ],
      [
        { name: 'Dota 2', exePath: 'X:\\dota2.exe' },
        { name: 'Counter-Strike 2', exePath: 'C:\\Games\\CS2.exe' },
      ],
    );
    expect(fresh.map((g) => g.name)).toEqual(['Ballance']);
  });
});

describe('Yuklangan o‘yin rasmi — sifat', () => {
  it('katta rasm nisbati saqlanib 1200×1800 ga kichrayadi, kichigi kattalashtirilmaydi', async () => {
    const big = await new Jimp({ width: 3000, height: 4000, color: 0x3366ccff }).getBuffer(
      JimpMime.png,
    );
    const out = await normalizeCover(big);
    expect(out?.mime).toBe('image/jpeg');
    const img = await Jimp.read(out!.data);
    // 3000×4000 → 1200×1600 (eni chegarada, bo'yi GAME_ICON_MAX_H ichida)
    expect([img.bitmap.width, img.bitmap.height]).toEqual([GAME_ICON_MAX_W, 1600]);
    expect(img.bitmap.height).toBeLessThanOrEqual(GAME_ICON_MAX_H);

    const small = await new Jimp({ width: 460, height: 215, color: 0xff0000ff }).getBuffer(
      JimpMime.png,
    );
    const s = await Jimp.read((await normalizeCover(small))!.data);
    expect([s.bitmap.width, s.bitmap.height]).toEqual([460, 215]);
  });
});
