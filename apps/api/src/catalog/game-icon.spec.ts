import { cleanGameTitle, steamNameMatches } from './game-icon.service';
import { newGamesFrom } from '../programs/game-auto-import.service';
import { wrapTitle } from './game-cover';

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
