/**
 * ClubPass Admin — desktop qobiq. Admin panelni (Next.js) sozlangan server manzilidan yuklaydi:
 * kirish tokeni panelning localStorage'ida, Electron doimiy profilida saqlanadi (avtomatik kirish).
 * Qo'shimchalar: tizim bildirishnomalari (panel `window.clubpassDesktop.notify`), tray, avtoyuklash,
 * avtomatik yangilanish (electron-updater, generic provider).
 */
import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  nativeImage,
  net,
  Notification,
  screen,
  session,
  shell,
  Tray,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
} from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig, normalizeServerUrl, saveConfig, type DesktopConfig } from './config';
import { texts } from './i18n';
import { log } from './log';
import { Updater } from './updater';
import { sendWake } from './wake';

declare const __UPDATE_URL__: string;

const APP_ID = 'uz.clubpass.admin';
const isMac = process.platform === 'darwin';

// Panel ovozli xabarlari foydalanuvchi bosmasidan ham chalinsin (AudioContext/Audio autoplay)
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.setAppUserModelId(APP_ID); // Windows bildirishnomalari uchun shart

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  void app.whenReady().then(start);
}

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let hiddenHintShown = false;
let cfg: DesktopConfig = {};
let t = texts('uz');
let updater: Updater | null = null;
let offlineRetry: NodeJS.Timeout | null = null;

const setupFile = () => join(__dirname, 'setup.html');
const setupUrlPrefix = () => pathToFileURL(setupFile()).href;
const serverOrigin = () => cfg.serverUrl ?? null;

function start(): void {
  cfg = loadConfig();
  // Standart — o'zbekcha (tizim tili ko'pincha ruscha bo'ladi); ruscha faqat config.locale = "ru"
  t = texts(cfg.locale ?? 'uz');
  app.setName(t.appName);

  // Birinchi ishga tushishda (o'rnatilgan ilova) kompyuter yoqilganda ochiladigan qilamiz
  if (app.isPackaged && !cfg.autoStartInitialized) {
    setAutoStart(true);
    cfg.autoStartInitialized = true;
    saveConfig(cfg);
  }

  setupPermissions();
  setupIpc();
  setupMenu();
  createWindow(!startedHidden());
  createTray();

  const updateUrl = cfg.updateUrl || process.env.CLUBPASS_UPDATE_URL || __UPDATE_URL__;
  updater = new Updater(updateUrl, t, notify, () => rebuildTrayMenu());
  log('[start]', `v${app.getVersion()}`, process.platform, serverOrigin() ?? '(server yo‘q)');
  updater.start();
}

function startedHidden(): boolean {
  if (process.argv.includes('--hidden')) return true;
  return isMac && app.getLoginItemSettings().wasOpenedAtLogin === true;
}

function createWindow(show: boolean): void {
  const b = cfg.bounds;
  const visible = b && screen.getAllDisplays().some((d) => rectInside(b, d.workArea));
  win = new BrowserWindow({
    width: visible ? b.width : 1440,
    height: visible ? b.height : 900,
    x: visible ? b.x : undefined,
    y: visible ? b.y : undefined,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    title: t.appName,
    backgroundColor: '#0b1020',
    icon: isMac ? undefined : join(__dirname, 'icon.png'),
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // Oyna yashirin/fonda bo'lsa ham WS va ovozli xabarlar sekinlashmasin
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  if (b?.maximized) win.maximize();

  win.once('ready-to-show', () => {
    if (show) win?.show();
  });

  // Sahifa `window.close()` chaqirsa oyna 'close'siz yo'q bo'ladi — oynasiz qolsak WS va
  // bildirishnomalar to'xtaydi, shuning uchun yashirin holda qayta yaratamiz
  win.on('closed', () => {
    win = null;
    if (quitting) return;
    log('[window] kutilmaganda yopildi — qayta yaratildi');
    createWindow(false);
  });

  win.on('close', (e) => {
    saveBounds();
    if (quitting) return;
    // Yopish tugmasi ilovani to'xtatmaydi — tray'da ishlab, bildirishnomalarni olib turadi
    e.preventDefault();
    win?.hide();
    if (!hiddenHintShown) {
      hiddenHintShown = true;
      notify(t.hiddenTitle, t.hiddenBody);
    }
  });

  const wc = win.webContents;
  // Boshqa saytlar ilova ichida ochilmaydi — tizim brauzerida
  wc.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (isTrustedUrl(url)) return;
    e.preventDefault();
    openExternal(url);
  });
  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    // -3 = ABORTED (navigatsiya almashdi) — xato emas
    if (!isMainFrame || code === -3 || url.startsWith('file:')) return;
    log('[load] xato', code, desc, url);
    showSetup(true);
  });
  wc.on('render-process-gone', (_e, d) => {
    log('[renderer] to‘xtadi', d.reason);
    setTimeout(() => loadPanel(), 1000);
  });
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const mod = isMac ? input.meta : input.control;
    if (input.key === 'F5' || (mod && input.key.toLowerCase() === 'r')) {
      e.preventDefault();
      reload();
    } else if (!app.isPackaged && input.key === 'F12') {
      wc.toggleDevTools();
    }
  });

  if (serverOrigin()) loadPanel();
  else showSetup(false);
}

function rectInside(
  r: { x: number; y: number; width: number; height: number },
  a: Electron.Rectangle,
) {
  return (
    r.x >= a.x - 50 && r.y >= a.y - 50 && r.x + 100 <= a.x + a.width && r.y + 100 <= a.y + a.height
  );
}

function saveBounds(): void {
  if (!win || win.isMinimized()) return;
  cfg.bounds = { ...win.getNormalBounds(), maximized: win.isMaximized() };
  saveConfig(cfg);
}

function loadPanel(): void {
  const origin = serverOrigin();
  if (!win || !origin) return;
  stopOfflineRetry();
  void win.loadURL(origin + '/');
}

function reload(): void {
  if (!win) return;
  if (win.webContents.getURL().startsWith('file:') && serverOrigin()) loadPanel();
  else win.webContents.reload();
}

/** Sozlash sahifasi; offline=true — server javob bermadi, fonda qayta urinib turamiz */
function showSetup(offline: boolean): void {
  if (!win) return;
  void win.loadFile(setupFile(), { query: offline ? { offline: '1' } : {} });
  stopOfflineRetry();
  if (offline) {
    offlineRetry = setInterval(() => {
      const origin = serverOrigin();
      if (origin) void probe(origin).then((ok) => ok && loadPanel());
    }, 15_000);
  } else {
    showWindow();
  }
}

function stopOfflineRetry(): void {
  if (offlineRetry) clearInterval(offlineRetry);
  offlineRetry = null;
}

function showWindow(): void {
  if (!win) {
    createWindow(true);
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function isTrustedUrl(url: string): boolean {
  if (url.startsWith(setupUrlPrefix())) return true;
  const origin = serverOrigin();
  try {
    return origin !== null && new URL(url).origin === origin;
  } catch {
    return false;
  }
}

function openExternal(url: string): void {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
}

async function probe(origin: string): Promise<boolean> {
  try {
    const res = await net.fetch(origin + '/', { signal: AbortSignal.timeout(6000) });
    return res.status < 500;
  } catch {
    return false;
  }
}

function setupPermissions(): void {
  // Ruxsatlar faqat sozlangan server uchun (bildirishnoma, clipboard); boshqalarga — yo'q
  const allowed = new Set(['notifications', 'clipboard-sanitized-write', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
    cb(isTrustedUrl(wc.getURL()) && allowed.has(permission));
  });
}

/** IPC: panel faqat sozlangan origin'dan, sozlash sahifasi faqat lokal fayldan chaqira oladi */
function fromPanel(e: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const origin = serverOrigin();
  return !!origin && e.senderFrame?.origin === origin;
}
function fromSetup(e: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return (e.senderFrame?.url ?? '').startsWith(setupUrlPrefix());
}

function setupIpc(): void {
  ipcMain.handle('desktop:wake', async (e, mac: unknown) => {
    if (!fromPanel(e) || e.sender !== win?.webContents || e.senderFrame !== e.sender.mainFrame) {
      return false;
    }
    const sent = await sendWake(mac).catch(() => false);
    log('[wake]', sent ? 'UDP yuborildi' : 'UDP yuborilmadi');
    return sent;
  });

  ipcMain.on('desktop:notify', (e, payload: unknown) => {
    if (!fromPanel(e)) return;
    const p = payload as { title?: unknown; body?: unknown };
    if (typeof p?.body !== 'string') return;
    const title = typeof p.title === 'string' && p.title ? p.title : t.appName;
    // Oyna ko'rinib, fokusda bo'lsa panelning o'z toast'i yetarli
    if (win?.isVisible() && win.isFocused()) return;
    notify(title.slice(0, 120), p.body.slice(0, 300));
    if (!isMac) win?.flashFrame(true);
  });

  ipcMain.handle('setup:get', (e) => {
    if (!fromSetup(e)) return null;
    return { serverUrl: cfg.serverUrl ?? '', texts: t, version: app.getVersion() };
  });
  ipcMain.handle('setup:test', async (e, input: unknown) => {
    if (!fromSetup(e) || typeof input !== 'string') return { ok: false, error: 'invalid' };
    const origin = normalizeServerUrl(input);
    if (!origin) return { ok: false, error: 'invalid' };
    return (await probe(origin)) ? { ok: true, origin } : { ok: false, error: 'fail' };
  });
  ipcMain.handle('setup:save', (e, input: unknown) => {
    if (!fromSetup(e) || typeof input !== 'string') return { ok: false, error: 'invalid' };
    const origin = normalizeServerUrl(input);
    if (!origin) return { ok: false, error: 'invalid' };
    cfg.serverUrl = origin;
    saveConfig(cfg);
    loadPanel();
    return { ok: true, origin };
  });
  ipcMain.handle('setup:retry', (e) => {
    if (fromSetup(e)) loadPanel();
  });
}

function notify(title: string, body: string): void {
  log('[notify]', title, '—', body);
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: true }); // ovozni panel o'zi chaladi
  n.on('click', () => showWindow());
  n.show();
}

function getAutoStart(): boolean {
  return app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin;
}

function setAutoStart(on: boolean): void {
  app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] });
}

function createTray(): void {
  const img = isMac
    ? nativeImage.createFromPath(join(__dirname, 'trayTemplate.png'))
    : nativeImage.createFromPath(join(__dirname, 'tray.png'));
  if (isMac) img.setTemplateImage(true);
  tray = new Tray(img);
  tray.setToolTip(t.appName);
  if (!isMac) tray.on('click', () => showWindow());
  rebuildTrayMenu();
}

function rebuildTrayMenu(): void {
  if (!tray) return;
  const items: MenuItemConstructorOptions[] = [
    { label: t.trayOpen, click: () => showWindow() },
    { label: t.trayReload, click: () => reload() },
    { label: t.trayServer, click: () => showSetup(false) },
    { type: 'separator' },
    {
      label: t.trayAutoStart,
      type: 'checkbox',
      checked: getAutoStart(),
      click: (item) => setAutoStart(item.checked),
    },
    updater?.downloaded
      ? { label: t.trayInstallUpdate, click: () => installUpdate() }
      : { label: t.trayCheckUpdate, click: () => updater?.check(true) },
    { type: 'separator' },
    { label: `${t.trayQuit}  (v${app.getVersion()})`, click: () => quit() },
  ];
  tray.setContextMenu(Menu.buildFromTemplate(items));
}

function installUpdate(): void {
  quitting = true;
  updater?.install();
}

function quit(): void {
  quitting = true;
  app.quit();
}

function setupMenu(): void {
  if (!isMac) {
    // Windows: menyu qatori kerak emas (yangilash — F5/Ctrl+R)
    Menu.setApplicationMenu(null);
    return;
  }
  // macOS: nusxa/qo'yish yorliqlari ishlashi uchun Edit menyusi shart
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [
          { role: 'reload' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { role: 'togglefullscreen' },
        ],
      },
      { role: 'windowMenu' },
    ]),
  );
}

app.on('before-quit', () => {
  quitting = true;
});
app.on('activate', () => showWindow());
// Tray'da ishlaydi — barcha oynalar yopilganda chiqmaydi
app.on('window-all-closed', () => undefined);
