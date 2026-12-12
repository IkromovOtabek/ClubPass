// Reliz: versiyani (ixtiyoriy) oshiradi, o'rnatuvchilarni yig'adi va GitHub'dagi doimiy
// `desktop-latest` relizga yuklaydi — o'rnatilgan ilovalar shu yerdan avtomatik yangilanadi.
//
//   pnpm --filter @clubpass/desktop release -- [--bump patch|minor|major|x.y.z] [--no-mac] [--dry-run]
//
// `gh` CLI (gh auth login) kerak. latest.yml eng oxirida yuklanadi — mijozlar o'rnatuvchi hali
// yuklanmagan versiyani ko'rmaydi. Har platformaning joriy va oxirgi 2 versiya fayllari qoladi.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { macInstallers, manifestVersion, staleReleaseAssets } from './release-assets.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const run = (cmd, argv, opts = {}) =>
  execFileSync(cmd, argv, { cwd: root, stdio: 'inherit', ...opts });
const out = (cmd, argv) => execFileSync(cmd, argv, { cwd: root, encoding: 'utf8' });

const pkgPath = join(root, 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const tag = pkg.clubpass.releaseTag;

// 1) Versiya
const bump = opt('bump');
if (bump) {
  const [ma, mi, pa] = pkg.version.split('.').map(Number);
  pkg.version =
    bump === 'major'
      ? `${ma + 1}.0.0`
      : bump === 'minor'
        ? `${ma}.${mi + 1}.0`
        : bump === 'patch'
          ? `${ma}.${mi}.${pa + 1}`
          : bump;
  if (!/^\d+\.\d+\.\d+$/.test(pkg.version)) throw new Error(`Noto'g'ri versiya: ${pkg.version}`);
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
}
const v = pkg.version;
console.log(`\n== ClubPass Admin v${v} → ${tag}\n`);

// 2) Yig'ish
const withMac = process.platform === 'darwin' && !flag('no-mac');
run('pnpm', ['run', 'dist:win']);
if (withMac) run('pnpm', ['run', 'dist:mac']);

// 3) Yuklanadigan fayllar (latest*.yml — oxirida)
const rel = (f) => join(root, 'release', f);
const winExe = `ClubPass-Admin-Setup-${v}.exe`;
const binaries = [winExe, `${winExe}.blockmap`];
const manifests = ['latest.yml'];
if (withMac) {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const base = `ClubPass-Admin-${v}-${arch}`;
  binaries.push(`${base}.dmg`, `${base}.zip`, `${base}.zip.blockmap`);
  manifests.push('latest-mac.yml');
}
for (const f of [...binaries, ...manifests]) {
  if (!existsSync(rel(f))) throw new Error(`Topilmadi: release/${f}`);
}
if (flag('dry-run')) {
  console.log('dry-run — yuklanmadi:', [...binaries, ...manifests].join(', '));
  process.exit(0);
}

// 4) Reliz (yo'q bo'lsa yaratiladi; prerelease — repo'ning «Latest» relizini egallamaydi)
const notes = (assets, macVersion) =>
  [
    `ClubPass admin paneli uchun desktop ilova — joriy versiya **v${v}**.`,
    '',
    `- Windows: [${winExe}](https://github.com/IkromovOtabek/ClubPass/releases/download/${tag}/${winExe})`,
    ...macInstallers(assets, macVersion).map(
      (a) =>
        `- macOS: [${a}](https://github.com/IkromovOtabek/ClubPass/releases/download/${tag}/${a})`,
    ),
    '',
    'O‘rnatilgan ilovalar shu relizdan avtomatik yangilanadi (`latest.yml`). Qo‘lda o‘zgartirmang —',
    '`pnpm --filter @clubpass/desktop release` bilan yangilanadi.',
  ].join('\n');

let exists = true;
try {
  out('gh', ['release', 'view', tag, '--json', 'tagName']);
} catch {
  exists = false;
}
if (!exists) {
  run('gh', [
    'release',
    'create',
    tag,
    '--title',
    'ClubPass Admin (desktop)',
    '--notes',
    notes(binaries, withMac ? v : null),
    '--prerelease',
  ]);
}

run('gh', ['release', 'upload', tag, '--clobber', ...binaries.map(rel)]);
run('gh', ['release', 'upload', tag, '--clobber', ...manifests.map(rel)]);

// 5) Faqat o'z platformasining eski fayllarini tozalaymiz; amaldagi manifest doim ustun.
const assets = JSON.parse(out('gh', ['release', 'view', tag, '--json', 'assets'])).assets.map(
  (a) => a.name,
);
function readManifest(name) {
  if (!assets.includes(name)) return null;
  try {
    return manifestVersion(
      out('gh', ['release', 'download', tag, '--pattern', name, '--output', '-']),
    );
  } catch {
    console.warn(`${name} o‘qilmadi, shu platforma fayllari saqlanadi.`);
    return null;
  }
}
const versions = { windows: readManifest('latest.yml'), mac: readManifest('latest-mac.yml') };
for (const a of staleReleaseAssets(assets, versions)) {
  console.log('o‘chirilmoqda:', a);
  run('gh', ['release', 'delete-asset', tag, a, '--yes']);
}
run('gh', ['release', 'edit', tag, '--notes', notes(assets, versions.mac)]);
console.log(`\nTayyor: v${v} → https://github.com/IkromovOtabek/ClubPass/releases/tag/${tag}`);
