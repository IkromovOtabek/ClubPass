import { describe, expect, it } from 'vitest';
import { fixLaunchArgs } from './launch-args';

describe('fixLaunchArgs', () => {
  it('CS 1.6: + siz konsol o‘zgaruvchilariga + qo‘shiladi', () => {
    expect(
      fixLaunchArgs('D:\\game\\CS 1.6\\hl.exe', '-game cstrike -freq 100 fps_modem 200 fps_max 200'),
    ).toBe('-game cstrike -freq 100 +fps_modem 200 +fps_max 200');
  });

  it('to‘g‘ri yozilgani va kalit qiymati o‘zgarmaydi', () => {
    expect(fixLaunchArgs('C:\\cs2.exe', '-novid +fps_max 300 -console')).toBe('-novid +fps_max 300 -console');
    expect(fixLaunchArgs('hl.exe', '-game cstrike_russian')).toBe('-game cstrike_russian');
  });

  it('boshqa o‘yin va bo‘sh qiymat', () => {
    expect(fixLaunchArgs('D:\\gta5.exe', 'fps_max 200')).toBe('fps_max 200');
    expect(fixLaunchArgs('hl.exe', '   ')).toBeNull();
    expect(fixLaunchArgs('hl.exe', null)).toBeNull();
  });
});
