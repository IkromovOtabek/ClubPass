import { app } from 'electron';
import { autoUpdater } from 'electron-updater';
import type { DesktopTexts } from './i18n';
import { log } from './log';

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

/**
 * Avtomatik yangilanish: generic provider (statik papka: latest.yml / latest-mac.yml + o'rnatuvchilar).
 * Faqat o'rnatilgan ilovada va manzil berilganda ishlaydi. Yuklab olingach — bildirishnoma,
 * o'rnatish ilova yopilganda yoki tray'dagi «Yangilash» bilan.
 */
export class Updater {
  downloaded = false;
  private manual = false;

  constructor(
    private readonly url: string,
    private readonly t: DesktopTexts,
    private readonly notify: (title: string, body: string) => void,
    private readonly onChange: () => void,
  ) {}

  get enabled(): boolean {
    return app.isPackaged && /^https?:\/\//.test(this.url);
  }

  start(): void {
    if (!this.enabled) return;
    autoUpdater.logger = {
      info: (m?: unknown) => log('[update]', m),
      warn: (m?: unknown) => log('[update] warn', m),
      error: (m?: unknown) => log('[update] error', m),
      debug: () => undefined,
    };
    autoUpdater.setFeedURL({ provider: 'generic', url: this.url });
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.disableWebInstaller = true;
    autoUpdater.on('update-downloaded', () => {
      this.downloaded = true;
      this.notify(this.t.updateReadyTitle, this.t.updateReadyBody);
      this.onChange();
    });
    autoUpdater.on('update-not-available', () => {
      if (this.manual) this.notify(this.t.appName, this.t.updateNone);
      this.manual = false;
    });
    autoUpdater.on('error', () => {
      if (this.manual) this.notify(this.t.appName, this.t.updateError);
      this.manual = false;
    });
    this.check(false);
    setInterval(() => this.check(false), CHECK_EVERY_MS).unref();
  }

  check(manual: boolean): void {
    if (!this.enabled) {
      if (manual) this.notify(this.t.appName, this.t.updateDisabled);
      return;
    }
    this.manual = manual;
    autoUpdater.checkForUpdates().catch(() => undefined);
  }

  install(): void {
    autoUpdater.quitAndInstall(false, true);
  }
}
