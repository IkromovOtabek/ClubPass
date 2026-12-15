import {
  cleanGameTitle,
  isBetterCover,
  isGoodCover,
  pickGrid,
  steamNameMatches,
} from './game-icon.service';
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
    expect(steamNameMatches('Need for Speed: Most Wanted', 'Need for Speed Most Wanted 2005')).toBe(
      true,
    );
  });

  it('uzun nom qatorlarga bo‘linadi', () => {
    expect(wrapTitle('COUNTER-STRIKE 1.6 (INFINITY)', 16, 4)).toEqual([
      'COUNTER-STRIKE',
      '1.6 (INFINITY)',
    ]);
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

describe('O‘yin rasmlari agenti — sifatni solishtirish', () => {
  const tall = { w: 1200, h: 1800 };
  it('tik va tiniq muqova yaxshi; kichik yoki gorizontal — yo‘q', () => {
    expect(isGoodCover(tall)).toBe(true);
    expect(isGoodCover({ w: 600, h: 900 })).toBe(true);
    expect(isGoodCover({ w: 342, h: 482 })).toBe(false);
    expect(isGoodCover({ w: 460, h: 215 })).toBe(false);
  });

  it('neon/AI o‘rnini haqiqiy muqova oladi, neon hech narsani almashtirmaydi', () => {
    expect(
      isBetterCover({ source: 'NEON', dims: { w: 600, h: 900 } }, { source: 'STEAM', dims: tall }),
    ).toBe(true);
    expect(
      isBetterCover(
        { source: 'AI', dims: { w: 1024, h: 1536 } },
        { source: 'STEAMGRIDDB', dims: { w: 600, h: 900 } },
      ),
    ).toBe(true);
    expect(isBetterCover({ source: 'NEON', dims: null }, { source: 'AI', dims: tall })).toBe(true);
    expect(isBetterCover({ source: 'AI', dims: tall }, { source: 'AI', dims: tall })).toBe(false);
    expect(
      isBetterCover(
        { source: 'STEAM', dims: { w: 460, h: 215 } },
        { source: 'NEON', dims: { w: 600, h: 900 } },
      ),
    ).toBe(false);
  });

  it('gorizontal Steam rasmi tik muqovaga, kichigi kattarog‘iga almashadi', () => {
    expect(
      isBetterCover(
        { source: 'STEAM', dims: { w: 460, h: 215 } },
        { source: 'STEAMGRIDDB', dims: { w: 600, h: 900 } },
      ),
    ).toBe(true);
    expect(
      isBetterCover(
        { source: 'STEAMGRIDDB', dims: { w: 600, h: 900 } },
        { source: 'STEAM', dims: tall },
      ),
    ).toBe(true);
    expect(
      isBetterCover(
        { source: 'STEAM', dims: tall },
        { source: 'STEAMGRIDDB', dims: { w: 600, h: 900 } },
      ),
    ).toBe(false);
    expect(isBetterCover({ source: 'STEAM', dims: tall }, { source: 'AI', dims: tall })).toBe(
      false,
    );
  });

  it('SteamGridDB: tiniq tik, keyin ovoz; nsfw, hazil, gorizontal va http tashlanadi', () => {
    const u = (n: string) => 'https://cdn2.steamgriddb.com/grid/' + n + '.png';
    expect(
      pickGrid([
        { url: u('small'), width: 342, height: 482, score: 50 },
        { url: u('nsfw'), width: 600, height: 900, score: 99, nsfw: true },
        { url: u('wide'), width: 920, height: 430, score: 90 },
        { url: 'http://x/y.png', width: 600, height: 900, score: 80 },
        { url: u('good'), width: 600, height: 900, score: 3 },
        { url: u('best'), width: 600, height: 900, score: 7 },
      ])?.url,
    ).toBe(u('best'));
    expect(pickGrid([{ url: u('wide'), width: 920, height: 430 }])).toBeNull();
  });
});
