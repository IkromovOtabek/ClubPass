import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Env } from '../config/env';

export type AgentSource =
  { kind: 'url'; url: string } | { kind: 'file'; path: string; size: number; mtimeMs: number };

/** Agent arxivi qayerda: tashqi havola (AGENT_DOWNLOAD_URL) yoki serverdagi zip (AGENT_DOWNLOAD_FILE) */
export function agentSource(
  env: Pick<Env, 'AGENT_DOWNLOAD_URL' | 'AGENT_DOWNLOAD_FILE'>,
): AgentSource | null {
  if (env.AGENT_DOWNLOAD_URL) return { kind: 'url', url: env.AGENT_DOWNLOAD_URL };
  if (!env.AGENT_DOWNLOAD_FILE) return null;
  const path = resolve(process.cwd(), env.AGENT_DOWNLOAD_FILE);
  try {
    const st = statSync(path);
    return st.isFile() ? { kind: 'file', path, size: st.size, mtimeMs: st.mtimeMs } : null;
  } catch {
    return null;
  }
}

/**
 * Ulash exe'si (`ClubPass-ulash.exe`): AGENT_DOWNLOAD_FILE arxivi yonida (publish.sh yozadi).
 * Ichida sir yo'q — klub tokenini panel brauzerda exe oxiriga qo'shadi.
 */
export function agentConnectorPath(env: Pick<Env, 'AGENT_DOWNLOAD_FILE'>): string | null {
  if (!env.AGENT_DOWNLOAD_FILE) return null;
  const path = join(dirname(resolve(process.cwd(), env.AGENT_DOWNLOAD_FILE)), 'ClubPass-ulash.exe');
  try {
    return statSync(path).isFile() ? path : null;
  } catch {
    return null;
  }
}

export interface AgentRelease {
  version: string;
  sha256: string;
  sizeBytes: number;
}

/**
 * Avto-yangilash uchun arxiv: faqat serverdagi zip (sha256 server o'zi hisoblaydi — tashqi havolaga
 * ishonmaymiz) va yonidagi `<zip>.json` (`{"version": "0.1.5"}`, publish.sh yozadi).
 */
let cache: { key: string; release: AgentRelease } | null = null;

export async function agentRelease(
  env: Pick<Env, 'AGENT_DOWNLOAD_URL' | 'AGENT_DOWNLOAD_FILE'>,
): Promise<AgentRelease | null> {
  const src = agentSource(env);
  if (src?.kind !== 'file') return null;
  let version: string;
  try {
    const meta = JSON.parse(readFileSync(src.path + '.json', 'utf8')) as { version?: unknown };
    if (typeof meta.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(meta.version)) return null;
    version = meta.version;
  } catch {
    return null;
  }
  const key = `${src.path}|${src.size}|${src.mtimeMs}|${version}`;
  if (cache?.key === key) return cache.release;
  const sha256 = await new Promise<string>((ok, fail) => {
    const h = createHash('sha256');
    createReadStream(src.path)
      .on('data', (c) => h.update(c))
      .on('end', () => ok(h.digest('hex')))
      .on('error', fail);
  });
  const release = { version, sha256, sizeBytes: src.size };
  cache = { key, release };
  return release;
}
