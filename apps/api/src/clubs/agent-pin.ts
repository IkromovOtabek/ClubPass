import { pbkdf2Sync, randomBytes } from 'node:crypto';
import type { AgentPin } from '@clubpass/shared';

const PREFIX = 'pbkdf2-sha256';
const ITERATIONS = 210_000;

/**
 * Agent texnik rejimi PIN'i. Agent offline ham tekshira olishi uchun hash agentga yuboriladi,
 * shuning uchun sekin KDF (PBKDF2, .NET'da `Rfc2898DeriveBytes.Pbkdf2` bilan bir xil).
 */
export function hashAgentPin(pin: string): string {
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(pin, salt, ITERATIONS, 32, 'sha256');
  return [PREFIX, ITERATIONS, salt.toString('hex'), hash.toString('hex')].join('$');
}

/** DB'dagi satr → agentga yuboriladigan shakl (noto'g'ri format bo'lsa null). */
export function parseAgentPin(stored: string | null | undefined): AgentPin | null {
  if (!stored) return null;
  const [prefix, iter, salt, hash] = stored.split('$');
  const iterations = Number(iter);
  if (prefix !== PREFIX || !Number.isInteger(iterations) || !salt || !hash) return null;
  return { salt, iterations, hash };
}

export function verifyAgentPin(pin: string, pinHash: AgentPin): boolean {
  const hash = pbkdf2Sync(pin, Buffer.from(pinHash.salt, 'hex'), pinHash.iterations, 32, 'sha256');
  return hash.toString('hex') === pinHash.hash;
}
