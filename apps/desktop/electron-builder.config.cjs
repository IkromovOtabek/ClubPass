// electron-builder sozlamasi. Yangilanish manzili: DESKTOP_UPDATE_URL (latest.yml shu yerga joylanadi).
// Imzolash: Windows — CSC_LINK/CSC_KEY_PASSWORD, macOS — Developer ID (README'ga qarang).
const updateUrl = process.env.DESKTOP_UPDATE_URL || 'https://updates.invalid/clubpass-desktop';

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'uz.clubpass.admin',
  productName: 'ClubPass Admin',
  directories: { output: 'release', buildResources: 'build' },
  // Hammasi esbuild bilan dist/ ga yig'ilgan — node_modules kerak emas
  files: ['dist/**/*', 'package.json'],
  npmRebuild: false,
  asar: true,
  publish: [{ provider: 'generic', url: updateUrl }],
  // Yangi NSIS 3.12 to'plami — Apple Silicon Mac'da ham (Rosetta'siz) .exe yig'iladi
  toolsets: { nsis: '1.2.1' },
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'build/icon.png',
    artifactName: 'ClubPass-Admin-Setup-${version}.${ext}',
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'ClubPass Admin',
    runAfterFinish: true,
  },
  mac: {
    target: [{ target: 'dmg' }, { target: 'zip' }],
    category: 'public.app-category.business',
    icon: 'build/icon.png',
    artifactName: 'ClubPass-Admin-${version}-${arch}.${ext}',
    // Imzo bo'lmasa (CSC_LINK/Keychain'da Developer ID yo'q) imzosiz yig'iladi
    identity: process.env.CSC_LINK || process.env.CSC_NAME ? undefined : null,
  },
};
