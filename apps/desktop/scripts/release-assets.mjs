/** Versiya satri electron-builder yaratgan manifestning yuqori darajadagi maydoni. */
export function manifestVersion(contents) {
  return /^version:[ \t]*['"]?(\d+\.\d+\.\d+)['"]?[ \t]*\r?$/m.exec(contents)?.[1] ?? null;
}

const PATTERNS = {
  windows: /^ClubPass-Admin-Setup-(\d+\.\d+\.\d+)\.exe(?:\.blockmap)?$/,
  mac: /^ClubPass-Admin-(\d+\.\d+\.\d+)-(?:arm64|x64)\.(?:dmg|zip)(?:\.blockmap)?$/,
};

function versionOf(name, platform) {
  return PATTERNS[platform].exec(name)?.[1];
}

function compareVersions(a, b) {
  const [majorA, minorA, patchA] = a.split('.').map(Number);
  const [majorB, minorB, patchB] = b.split('.').map(Number);
  return majorA - majorB || minorA - minorB || patchA - patchB;
}

export function staleReleaseAssets(assets, versions) {
  return Object.keys(PATTERNS).flatMap((platform) => {
    const current = versions[platform];
    // Manifest mavjud bo'lmasa yoki o'qilmasa, platforma fayllarini o'chirmaymiz.
    if (!current) return [];
    const platformAssets = assets.filter((name) => versionOf(name, platform));
    const available = [...new Set(platformAssets.map((name) => versionOf(name, platform)))];
    const keep = new Set([current, ...available.sort(compareVersions).slice(-2)]);
    return platformAssets.filter((name) => !keep.has(versionOf(name, platform)));
  });
}

export function macInstallers(assets, activeVersion) {
  return activeVersion
    ? assets.filter((name) => name.endsWith('.dmg') && versionOf(name, 'mac') === activeVersion)
    : [];
}
