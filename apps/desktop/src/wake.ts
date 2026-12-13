import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';

/** Electron faqat MAC qabul qiladi. Paket, interfeyslar va portlar shu yerda tanlanadi. */
export function magicPacket(mac: unknown): Buffer | null {
  if (typeof mac !== 'string' || !/^([\da-f]{2}:){5}[\da-f]{2}$/i.test(mac)) return null;
  const addr = Buffer.from(mac.replaceAll(':', ''), 'hex');
  if ((addr[0]! & 1) !== 0 || addr.every((b) => b === 0)) return null;
  return Buffer.alloc(102, 0xff).fill(addr, 6);
}

export function lanTargets(interfaces = networkInterfaces()) {
  const targets = new Map<string, string>();
  for (const nic of Object.values(interfaces).flat()) {
    if (!nic || nic.internal || nic.family !== 'IPv4') continue;
    // /31 va /32 (masalan, VPN) da broadcast manzil yo'q.
    const mask = nic.netmask.split('.').map(Number);
    if (mask[3]! >= 254 || nic.netmask === '0.0.0.0') continue;
    const broadcast = nic.address
      .split('.')
      .map((octet, i) => Number(octet) | (255 ^ mask[i]!))
      .join('.');
    targets.set(nic.address, broadcast);
  }
  return targets;
}

function broadcastPacket(packet: Buffer, source: string, broadcast: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createSocket('udp4');
    let closed = false;
    const finish = (ok: boolean) => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      socket.close();
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), 1500);
    socket.on('error', () => finish(false));
    socket.bind(0, source, () => {
      if (closed) return;
      try {
        socket.setBroadcast(true);
        let pending = 2;
        let sent = false;
        for (const port of [9, 7]) {
          socket.send(packet, port, broadcast, (error) => {
            if (!error) sent = true;
            if (--pending === 0) finish(sent);
          });
        }
      } catch {
        finish(false);
      }
    });
  });
}

/** Kamida bir interfeysda UDP yuborilganini tasdiqlaydi. PC ulanishi alohida kuzatiladi. */
export async function sendWake(mac: unknown): Promise<boolean> {
  const packet = magicPacket(mac);
  if (!packet) return false;
  const results = await Promise.allSettled(
    [...lanTargets()].map(([source, broadcast]) => broadcastPacket(packet, source, broadcast)),
  );
  return results.some((r) => r.status === 'fulfilled' && r.value);
}
