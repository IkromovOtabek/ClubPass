import assert from 'node:assert/strict';
import { test } from 'node:test';
import { macInstallers, manifestVersion, staleReleaseAssets } from './release-assets.mjs';

const win = (version) => `ClubPass-Admin-Setup-${version}.exe`;
const mac = (version, ext = 'dmg') => `ClubPass-Admin-${version}-arm64.${ext}`;

test('Windows relizlari macOS manifestidagi fayllarni saqlaydi', () => {
  const assets = [
    win('0.1.3'),
    win('0.1.4'),
    win('0.1.5'),
    mac('0.1.1'),
    mac('0.1.2'),
    mac('0.1.3'),
    mac('0.1.3', 'zip'),
    `${mac('0.1.3', 'zip')}.blockmap`,
    'latest-mac.yml',
    'other-0.1.0.zip',
  ];
  assert.deepEqual(staleReleaseAssets(assets, { windows: '0.1.5', mac: '0.1.3' }), [
    win('0.1.3'),
    mac('0.1.1'),
  ]);
  assert.deepEqual(macInstallers(assets, '0.1.3'), [mac('0.1.3')]);
});

test('joriy eski versiya va o‘qilmagan manifest platformasi saqlanadi', () => {
  const assets = [win('0.1.1'), win('0.1.8'), win('0.1.9'), win('0.1.10'), mac('0.1.0')];
  assert.equal(manifestVersion('version: 0.1.1\r\nfiles: []'), '0.1.1');
  assert.equal(manifestVersion('path: bad'), null);
  assert.deepEqual(staleReleaseAssets(assets, { windows: '0.1.1', mac: null }), [win('0.1.8')]);
});
