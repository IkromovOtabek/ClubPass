import {
  cleanGameTitle,
  isBetterCover,
  isGameArticle,
  isGoodCover,
  pickGrid,
  steamNameMatches,
  wikiTitleMatches,
} from './game-icon.service';
import { newGamesFrom } from '../programs/game-auto-import.service';
import { Jimp, JimpMime } from 'jimp';
import { GAME_ICON_MAX_H, GAME_ICON_MAX_W, normalizeCover, wrapTitle } from './game-cover';

describe("O'yin rasmi — Steam nomini moslash", () => {
  it('izoh va versiya tashlanadi', () => {
    expect(cleanGameTitle('Counter-Strike 1.6 (Infinity)')).toBe('Counter-Strike');
    expect(cleanGameTitle('WarCraft III: Frozen Throne 1.24')).toBe('WarCraft III: Frozen Throne');
    expect(cleanGameTitle('Far Cry 4')).toBe('Far Cry 4');
    expect(cleanGameTitle('Return to Castle Wolfenstein HD')).toBe('Return to Castle Wolfenstein');
  });

  it('teng yoki yaqin nom mos, boshqa o‘yin emas', () => {
    expect(steamNameMatches('Counter-Strike', 'Counter-Strike')).toBe(true);
    expect(steamNameMatches('Grand Theft Auto V', 'Grand Theft Auto V Legacy')).toBe(true);
    expect(steamNameMatches('Far Cry', 'Far Cry 2: Fortune’s Edition')).toBe(false);
    expect(steamNameMatches('Dota 2', 'Dota Underlords')).toBe(false);
    expect(steamNameMatches('Battle Tanks', 'Battle Tanks Online')).toBe(false);
    expect(steamNameMatches('Golf vs Zombies', 'Golf VS Zombies')).toBe(true);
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

describe("O'yin rasmi — Wikipedia maqolasini moslash", () => {
  it('aniqlashtirish, qism raqami va seriya nomi hisobga olinadi', () => {
    expect(wikiTitleMatches('WALL-E', 'WALL-E (video game)')).toBe(true);
    expect(wikiTitleMatches('FIFA 07', 'FIFA 07')).toBe(true);
    expect(
      wikiTitleMatches('Call of Duty 6: Modern Warfare 2', 'Call of Duty: Modern Warfare 2'),
    ).toBe(true);
    expect(wikiTitleMatches('Red Alert 2', 'Command & Conquer: Red Alert 2')).toBe(true);
    expect(wikiTitleMatches('WarCraft III: Frozen Throne', 'Warcraft III: The Frozen Throne')).toBe(
      true,
    );
    expect(wikiTitleMatches('WarCraft III', 'Warcraft III: Reign of Chaos')).toBe(true);
  });

  it('boshqa qism yoki boshqa o‘yin mos emas', () => {
    expect(
      wikiTitleMatches(
        'Call of Duty 8: Modern Warfare 3',
        'Call of Duty: Modern Warfare III (2023 video game)',
      ),
    ).toBe(false);
    expect(
      wikiTitleMatches('Call of Duty 6: Modern Warfare 2', 'Call of Duty 4: Modern Warfare'),
    ).toBe(false);
    expect(wikiTitleMatches('Battle Tanks', 'Tank (video game)')).toBe(false);
    expect(wikiTitleMatches('Red Alert 2', 'Command & Conquer: Red Alert 3')).toBe(false);
    expect(wikiTitleMatches('Far Cry', 'Far Cry 2')).toBe(false);
  });

  it('faqat o‘yin maqolasi', () => {
    expect(isGameArticle('2003 video game')).toBe(true);
    expect(isGameArticle('Platform video game')).toBe(true);
    expect(isGameArticle('2003 video game expansion')).toBe(true);
    expect(isGameArticle('Video game digital distribution service')).toBe(false);
    expect(isGameArticle('Video game series')).toBe(false);
    expect(isGameArticle('2008 film by Eric Darnell')).toBe(false);
  });
});
