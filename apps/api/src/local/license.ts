import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { LICENSE_PREFIX, licensePayloadSchema, type LicensePayload } from '@clubpass/shared';

/**
 * Litsenziya imzosini tekshiruvchi ochiq kalit (Ed25519). Yopiq kalit repoda emas —
 * `scripts/license.ts init` uni `~/.clubpass/license-private.pem`ga yozadi.
 */
export const LICENSE_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA2qnabe6X+2Xp/+cErmArIIT22TUgC8LaRcT0OaQFgqE=
-----END PUBLIC KEY-----
`;

/** Kalit: `CPL1.<base64url JSON>.<base64url imzo>` */
export function signLicense(payload: LicensePayload, privateKeyPem: string): string {
  const body = LICENSE_PREFIX + '.' + Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = sign(null, Buffer.from(body), createPrivateKey(privateKeyPem));
  return body + '.' + signature.toString('base64url');
}

/** Imzo yoki tuzilma noto'g'ri bo'lsa — null. */
export function readLicense(key: string, publicKeyPem: string): LicensePayload | null {
  // Messenjerdan ko'chirilganda qator uzilishi va bo'shliqlar qo'shilib qoladi
  const [prefix, data, signature, extra] = key.replace(/\s+/g, '').split('.');
  if (prefix !== LICENSE_PREFIX || !data || !signature || extra !== undefined) return null;
  try {
    const ok = verify(
      null,
      Buffer.from(prefix + '.' + data),
      createPublicKey(publicKeyPem),
      Buffer.from(signature, 'base64url'),
    );
    if (!ok) return null;
    const parsed = licensePayloadSchema.safeParse(
      JSON.parse(Buffer.from(data, 'base64url').toString('utf8')),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
