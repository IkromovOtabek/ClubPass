import { describe, expect, it } from 'vitest';
import {
  CAMERA_MEDIA_PATH_RE,
  cameraInputSchema,
  cameraMediaPath,
  cameraPathsFor,
} from './cameras';

describe('cameras', () => {
  it('kanal raqami yo‘lga qo‘yiladi', () => {
    expect(cameraPathsFor('HIKVISION', 3)[0]).toBe('/Streaming/Channels/302');
    expect(cameraPathsFor('HIKVISION', 1)[1]).toBe('/Streaming/Channels/101');
    expect(cameraPathsFor('DAHUA', 4)[0]).toBe('/cam/realmonitor?channel=4&subtype=1');
    expect(cameraPathsFor('UNIVIEW', 2)[0]).toBe('/unicast/c2/s1/live');
  });

  it('media yo‘li faqat cam/<uuid>', () => {
    const id = '0b6c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3';
    expect(CAMERA_MEDIA_PATH_RE.exec(cameraMediaPath(id))?.[1]).toBe(id);
    expect(CAMERA_MEDIA_PATH_RE.test('cam/../x')).toBe(false);
    expect(CAMERA_MEDIA_PATH_RE.test('cam/' + id + '/x')).toBe(false);
  });

  it('manzilda buyruq/bo‘shliq bo‘lmaydi', () => {
    const base = { name: 'Kirish', host: '192.168.1.64' };
    expect(cameraInputSchema.parse(base)).toMatchObject({ port: 554, brand: 'OTHER', channel: 1 });
    expect(cameraInputSchema.safeParse({ ...base, host: '1.2.3.4; rm' }).success).toBe(false);
    expect(cameraInputSchema.safeParse({ ...base, path: 'no-slash' }).success).toBe(false);
    expect(cameraInputSchema.safeParse({ ...base, path: '/a b' }).success).toBe(false);
  });
});
