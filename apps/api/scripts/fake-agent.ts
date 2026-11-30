/**
 * Soxta PC agenti (CLI). Haqiqiy Telegram/Mini App'siz to'liq oqimni sinash uchun.
 *
 *   pnpm --filter @clubpass/api fake-agent -- --key dev-agent-pc-1
 *
 * Buyruqlar (stdin): `end` — sessiyani agent tomondan tugatish, `q` — chiqish.
 */
import { createInterface } from 'node:readline';
import { FakeAgent } from './fake-agent.lib';

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

async function main(): Promise<void> {
  const agentKey = arg('key', process.env.AGENT_KEY);
  const serverUrl = arg('url', process.env.API_URL ?? 'http://localhost:4000')!;
  if (!agentKey) {
    console.error('Foydalanish: fake-agent --key <agentKey> [--url http://localhost:4000]');
    process.exit(1);
  }

  const agent = new FakeAgent({ serverUrl, agentKey });
  agent.on('log', (line: string) => console.log(new Date().toISOString().slice(11, 19), line));
  agent.on('unlocked', () => console.log('>>> EKRAN OCHIQ'));
  agent.on('locked', () => console.log('>>> EKRAN QULFLANDI'));

  try {
    await agent.connect();
  } catch (err) {
    console.error("Ulanib bo'lmadi:", (err as Error).message);
    process.exit(1);
  }

  const rl = createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    const cmd = line.trim();
    if (cmd === 'end') void agent.requestEnd().then((ok) => console.log('endRequest:', ok));
    if (cmd === 'q') {
      agent.disconnect();
      process.exit(0);
    }
  });
}

void main();
