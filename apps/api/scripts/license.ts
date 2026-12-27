/**
 * Lokal (internetsiz) server litsenziyalari.
 *
 *   pnpm --filter @clubpass/api license -- init
 *   pnpm --filter @clubpass/api license -- issue --server K7QM-2RXD-9HTA --club "Arena" --until 2027-12-31
 *
 * `init` yopiq kalitni ~/.clubpass/license-private.pem ga yozadi (bir marta; mavjudini almashtirmaydi)
 * va src/local/license.ts ga qo'yiladigan ochiq kalitni chiqaradi. Yopiq kalit yo'qolsa,
 * o'rnatilgan serverlarning muddatini uzaytirib bo'lmaydi — zaxira nusxasini saqlang.
 */
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { licensePayloadSchema } from '@clubpass/shared';
import { LICENSE_PUBLIC_KEY_PEM, readLicense, signLicense } from '../src/local/license';

const KEY_FILE =
  process.env.LICENSE_PRIVATE_KEY_FILE ?? path.join(homedir(), '.clubpass', 'license-private.pem');

function arg(name: string): string {
  const i = process.argv.indexOf('--' + name);
  const value = i >= 0 ? process.argv[i + 1] : undefined;
  if (!value) throw new Error(`--${name} kerak`);
  return value;
}

function init(): void {
  if (!existsSync(KEY_FILE)) {
    const { privateKey } = generateKeyPairSync('ed25519');
    mkdirSync(path.dirname(KEY_FILE), { recursive: true, mode: 0o700 });
    writeFileSync(KEY_FILE, privateKey.export({ type: 'pkcs8', format: 'pem' }), {
      mode: 0o600,
      flag: 'wx',
    });
    console.error('Yopiq kalit yaratildi: ' + KEY_FILE);
  }
  console.log(
    createPublicKey(readFileSync(KEY_FILE, 'utf8'))
      .export({ type: 'spki', format: 'pem' })
      .toString(),
  );
}

function issue(): void {
  const until = arg('until');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) throw new Error('--until YYYY-MM-DD ko‘rinishida');
  const payload = licensePayloadSchema.parse({
    serverId: arg('server').trim().toUpperCase(),
    club: arg('club'),
    issuedAt: new Date().toISOString(),
    // Shu kun oxirigacha, Toshkent vaqtida
    expiresAt: new Date(until + 'T23:59:59+05:00').toISOString(),
  });
  if (Date.parse(payload.expiresAt) <= Date.now()) throw new Error("--until o'tib ketgan sana");
  const key = signLicense(payload, readFileSync(KEY_FILE, 'utf8'));
  if (!readLicense(key, LICENSE_PUBLIC_KEY_PEM)) {
    throw new Error('Yopiq kalit src/local/license.ts dagi ochiq kalitga mos emas');
  }
  console.log(key);
}

try {
  const command = process.argv.slice(2).find((a) => a === 'init' || a === 'issue');
  if (command === 'init') init();
  else if (command === 'issue') issue();
  else
    throw new Error(
      'Foydalanish: license -- init | issue --server <kod> --club <nom> --until <YYYY-MM-DD>',
    );
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
