// Ikonkalarni admin panelning SVG logotipidan PNG'ga chizadi (Electron offscreen):
//   build/icon.png (1024, electron-builder .ico/.icns shundan yasaydi), build/tray.png (Windows tray),
//   build/trayTemplate(@2x).png (macOS menyu qatori — oq-qora shablon).
// Ishga tushirish: pnpm --filter @clubpass/desktop icons
const { app, BrowserWindow } = require('electron');
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const root = join(__dirname, '..');
const logo = readFileSync(join(root, '../admin/src/app/icon.svg'), 'utf8');

// Menyu qatori uchun: faqat shakl, qora rangda (macOS o'zi tema rangiga bo'yaydi)
const template = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<path d="M44.4 19.6A17.5 17.5 0 1 0 44.4 44.4" fill="none" stroke="#000" stroke-width="8" stroke-linecap="round"/>
<rect x="25" y="25" width="14" height="14" rx="3.2" fill="none" stroke="#000" stroke-width="4"/>
<rect x="48" y="28.5" width="7" height="7" rx="1.6" fill="#000"/></svg>`;

const size = 512;
let win;

async function render(svg, sizes) {
  win ??= new BrowserWindow({
    width: size,
    height: size,
    show: false,
    frame: false,
    transparent: true,
    webPreferences: { offscreen: true },
  });
  const html = `<html><body style="margin:0;background:transparent">
    <img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}" width="${size}" height="${size}"></body></html>`;
  const tmp = join(mkdtempSync(join(tmpdir(), 'cp-icon-')), 'icon.html');
  writeFileSync(tmp, html);
  await win.loadFile(tmp);
  await new Promise((r) => setTimeout(r, 300));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
  for (const [px, file] of sizes) {
    writeFileSync(
      join(root, 'build', file),
      img.resize({ width: px, height: px, quality: 'best' }).toPNG(),
    );
  }
}

app.disableHardwareAcceleration();
app.dock?.hide();
app.whenReady().then(async () => {
  await render(logo, [
    [1024, 'icon.png'],
    [32, 'tray.png'],
  ]);
  await render(template, [
    [16, 'trayTemplate.png'],
    [32, 'trayTemplate@2x.png'],
  ]);
  console.log('Ikonkalar build/ ga yozildi');
  app.quit();
});
