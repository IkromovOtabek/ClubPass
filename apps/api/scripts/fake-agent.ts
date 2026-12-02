/**
 * Soxta PC agenti (CLI). Haqiqiy Telegram/Mini App'siz to'liq oqimni sinash uchun.
 *
 *   pnpm --filter @clubpass/api fake-agent -- --key dev-agent-pc-1 [--qr]
 *
 * `--qr` — QR kodni terminalda chizadi (haqiqiy Telegram'da telefon bilan skanerlash uchun).
 * Buyruqlar (stdin): `end` — sessiyani agent tomondan tugatish, `menu` — menyu,
 * `order <N> [soni] [cash|wallet]` — menyudagi N-mahsulotga buyurtma, `q` — chiqish.
 */
import { createInterface } from 'node:readline';
import QRCode from 'qrcode';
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
  if (process.argv.includes('--qr')) {
    agent.on('qr', (qr: { url: string }) => {
      void QRCode.toString(qr.url, { type: 'terminal', small: true }).then((art) =>
        console.log(art),
      );
    });
  }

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
    if (cmd === 'menu' || cmd.startsWith('order')) void menuOrOrder(agent, cmd);
    if (cmd === 'q') {
      agent.disconnect();
      process.exit(0);
    }
  });
}

/** Menyudagi mahsulotlar tartib raqami bilan (`order` buyrug'i shu raqamni oladi) */
async function menuOrOrder(agent: FakeAgent, cmd: string): Promise<void> {
  const catalog = await agent.catalog();
  const items = (catalog?.menu ?? []).flatMap((c) => c.items);
  if (cmd === 'menu') {
    items.forEach((i, n) => console.log(`${n + 1}. ${i.name} — ${i.price} tiyin`));
    return;
  }
  const [, num, qty, pay] = cmd.split(/\s+/);
  const item = items[Number(num) - 1];
  if (!item) {
    console.log('Mahsulot topilmadi — avval `menu`');
    return;
  }
  const res = await agent.order({
    payMethod: pay === 'wallet' ? 'WALLET' : 'CASH',
    items: [{ menuItemId: item.id, qty: Number(qty) || 1 }],
    note: null,
  });
  console.log('order:', res.ok ? res.order?.id + ' ' + res.order?.total : res.error);
}

void main();
