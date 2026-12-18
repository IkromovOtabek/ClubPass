import { describe, expect, it } from 'vitest';
import { isGamePath } from './game-path';
import { createGameSchema, gamesSyncSchema } from './schemas';

describe('isGamePath', () => {
  it('exe, bat va cmd yo‘llarini qabul qiladi', () => {
    expect(isGamePath('C:\\Games\\CS2\\cs2.exe')).toBe(true);
    expect(
      isGamePath('D:\\diskda\\game\\CS 1.6 INFINITY_GIGABYTE\\Counter Strike Gigabyte.bat'),
    ).toBe(true);
    expect(isGamePath('D:\\game\\CS\\start.CMD')).toBe(true);
  });

  it('noto‘g‘ri yo‘llarni rad etadi', () => {
    expect(isGamePath('cs2.exe')).toBe(false);
    expect(isGamePath('C:\\Games\\CS2')).toBe(false);
    expect(isGamePath('C:\\Games\\readme.txt')).toBe(false);
    expect(isGamePath('\\\\server\\share\\game.exe')).toBe(false);
  });
});

describe('createGameSchema exePath', () => {
  it('.bat fayli bilan o‘yinni katalogga qo‘shish mumkin', () => {
    const parsed = createGameSchema.safeParse({
      name: 'CS 1.6 Infinity Gigabyte',
      exePath: 'D:\\diskda\\game\\CS 1.6 INFINITY_GIGABYTE\\Counter Strike Gigabyte.bat',
    });
    expect(parsed.success).toBe(true);
  });

  it('.exe bo‘lmagan faylni rad etadi', () => {
    expect(
      createGameSchema.safeParse({ name: 'Game', exePath: 'D:\\game\\readme.txt' }).success,
    ).toBe(false);
  });
});

describe('gamesSyncSchema', () => {
  it('skaner topgan .bat o‘yinni sinxronlashga qabul qiladi', () => {
    const parsed = gamesSyncSchema.safeParse({
      add: [
        {
          name: 'CS 1.6 Infinity Gigabyte',
          exePath: 'D:\\diskda\\game\\CS 1.6 INFINITY_GIGABYTE\\Counter Strike Gigabyte.bat',
        },
      ],
      removeIds: [],
    });
    expect(parsed.success).toBe(true);
  });
});
