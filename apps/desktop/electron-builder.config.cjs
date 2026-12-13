// electron-builder sozlamasi. Yangilanish manzili: DESKTOP_UPDATE_URL yoki package.json `clubpass.updateUrl`.
// Imzolash (sertifikat bo'lsa avtomatik, README'ga qarang):
//   Windows — CSC_LINK (.pfx) + CSC_KEY_PASSWORD; macOS — Developer ID (Keychain yoki CSC_LINK),
//   notarizatsiya — APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID.
const pkg = require('./package.json');
const updateUrl = process.env.DESKTOP_UPDATE_URL || pkg.clubpass.updateUrl;
const macSigned = Boolean(process.env.CSC_LINK || process.env.CSC_NAME);
const notarize = macSigned && Boolean(process.env.APPLE_TEAM_ID);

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
    extendInfo: {
      NSLocalNetworkUsageDescription:
        'ClubPass klub kompyuterlarini yoqish uchun mahalliy tarmoq orqali Wake-on-LAN signalini yuboradi.',
    },
    icon: 'build/icon.png',
    artifactName: 'ClubPass-Admin-${version}-${arch}.${ext}',
    // Apple Silicon uchun sertifikatsiz yig'ishda ham paket yaxlitligini ad-hoc imzo bilan saqlaymiz.
    identity: macSigned ? undefined : '-',
    hardenedRuntime: macSigned,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    notarize,
  },
};
