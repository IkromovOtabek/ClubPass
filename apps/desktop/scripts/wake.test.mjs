import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lanTargets, magicPacket, sendWake } from '../src/wake.ts';

test('WoL paketi 6 ta FF va 16 marta takrorlangan MAC dan iborat', () => {
  assert.equal(
    magicPacket('Aa:Bb:CC:dd:ee:10').toString('hex'),
    'ff'.repeat(6) + 'aabbccddee10'.repeat(16),
  );
});

test('noto‘g‘ri MAC, multicast va broadcast yuborilmaydi', async () => {
  for (const mac of [
    null,
    {},
    '00:00:00:00:00:00',
    'FF:FF:FF:FF:FF:FF',
    '01:11:22:33:44:55',
    '02:ff',
    'aa:bb:cc:dd:ee:ff:00',
    'aa:bb:cc:dd:ee:00\n',
  ]) {
    assert.equal(await sendWake(mac), false);
  }
});

test('faqat faol IPv4 tarmoqlarining o‘z broadcast manzillari', () => {
  const nic = (address, netmask) => ({ address, netmask, internal: false, family: 'IPv4' });
  const targets = lanTargets({
    local: [{ ...nic('127.0.0.1', '255.0.0.0'), internal: true }],
    ethernet: [nic('192.168.6.55', '255.255.252.0'), { family: 'IPv6' }],
    wifi: [nic('10.10.1.34', '255.255.255.224')],
    vpn: [nic('100.64.1.2', '255.255.255.255'), nic('10.0.0.1', '255.255.255.254')],
  });
  assert.deepEqual(
    [...targets],
    [
      ['192.168.6.55', '192.168.7.255'],
      ['10.10.1.34', '10.10.1.63'],
    ],
  );
});
