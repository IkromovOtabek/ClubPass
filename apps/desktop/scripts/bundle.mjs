// main/preload/sozlash sahifasini dist/ ga yig'adi. Bog'liqliklar (electron-updater) bundle ichiga
// kiradi — electron-builder node_modules'ni (pnpm symlinklari bilan) yig'ishi shart bo'lmaydi.
import { build } from 'esbuild';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const common = {
  bundle: true,
  sourcemap: false,
  logLevel: 'warning',
  define: {
    // Avtomatik yangilanish manzili: DESKTOP_UPDATE_URL yoki package.json `clubpass.updateUrl`
    // (GitHub `desktop-latest` relizi). Ishga tushganda config.json `updateUrl` ustun.
    __UPDATE_URL__: JSON.stringify(process.env.DESKTOP_UPDATE_URL || pkg.clubpass.updateUrl),
  },
};

await Promise.all([
  build({
    ...common,
    entryPoints: [join(root, 'src/main.ts')],
    outfile: join(out, 'main.js'),
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
  }),
  build({
    ...common,
    entryPoints: [join(root, 'src/preload.ts')],
    outfile: join(out, 'preload.js'),
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
  }),
  build({
    ...common,
    entryPoints: [join(root, 'src/setup/setup.ts')],
    outfile: join(out, 'setup.js'),
    platform: 'browser',
    format: 'iife',
    target: 'chrome130',
  }),
]);

copyFileSync(join(root, 'src/setup/setup.html'), join(out, 'setup.html'));
// Ikonkalar `pnpm icons` bilan build/ ga chiziladi (commit qilingan)
for (const f of ['icon.png', 'tray.png', 'trayTemplate.png', 'trayTemplate@2x.png']) {
  const src = join(root, 'build', f);
  if (existsSync(src)) copyFileSync(src, join(out, f));
}
