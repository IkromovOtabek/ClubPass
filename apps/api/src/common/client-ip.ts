import type { IncomingHttpHeaders } from 'node:http';

/** `::ffff:1.2.3.4` → `1.2.3.4` */
export function normalizeIp(ip: string | undefined | null): string | null {
  if (!ip) return null;
  const v = ip.trim();
  return v.startsWith('::ffff:') ? v.slice(7) : v || null;
}

function isLoopback(ip: string | null): boolean {
  return ip === '127.0.0.1' || ip === '::1' || (ip?.startsWith('127.') ?? false);
}

/**
 * Mijozning tashqi IP'si. `X-Forwarded-For` faqat so'rov lokal proksidan (nginx, Next) kelganda
 * hisobga olinadi — aks holda sarlavhani istalgan kishi soxtalashtirishi mumkin.
 * Zanjir o'ngdan chapga o'qiladi, loopback manzillar o'tkazib yuboriladi.
 */
export function clientIp(
  remoteAddress: string | undefined,
  headers: IncomingHttpHeaders,
): string | null {
  const remote = normalizeIp(remoteAddress);
  if (!isLoopback(remote)) return remote;
  const xff = headers['x-forwarded-for'];
  const chain = (Array.isArray(xff) ? xff.join(',') : (xff ?? ''))
    .split(',')
    .map((s) => normalizeIp(s))
    .filter((s): s is string => !!s);
  for (let i = chain.length - 1; i >= 0; i--) {
    if (!isLoopback(chain[i]!)) return chain[i]!;
  }
  return remote;
}
