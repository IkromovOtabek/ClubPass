/**
 * Rasmiy telegram-web-app.js ustidan yupqa qatlam (faqat ishlatiladigan qismlar tiplangan).
 * https://core.telegram.org/bots/webapps
 */

interface BottomButton {
  setText(text: string): BottomButton;
  show(): BottomButton;
  hide(): BottomButton;
  enable(): BottomButton;
  disable(): BottomButton;
  showProgress(leaveActive?: boolean): BottomButton;
  hideProgress(): BottomButton;
  onClick(cb: () => void): BottomButton;
  offClick(cb: () => void): BottomButton;
}

export interface RequestContactResult {
  status: 'sent' | 'cancelled';
  /** Imzolangan satr: contact=..&auth_date=..&hash=.. — serverda tekshiriladi */
  response?: string;
}

interface WebApp {
  initData: string;
  initDataUnsafe: {
    start_param?: string;
    user?: { id: number; first_name?: string; language_code?: string };
  };
  version: string;
  platform: string;
  colorScheme: 'light' | 'dark';
  ready(): void;
  expand(): void;
  isVersionAtLeast(v: string): boolean;
  MainButton: BottomButton;
  BackButton: {
    show(): void;
    hide(): void;
    onClick(cb: () => void): void;
    offClick(cb: () => void): void;
  };
  HapticFeedback: {
    notificationOccurred(type: 'error' | 'success' | 'warning'): void;
    impactOccurred(style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft'): void;
  };
  showConfirm(message: string, cb: (ok: boolean) => void): void;
  showAlert(message: string, cb?: () => void): void;
  showScanQrPopup(params: { text?: string }, cb: (text: string) => boolean | void): void;
  closeScanQrPopup(): void;
  requestContact(cb: (sent: boolean, result?: RequestContactResult) => void): void;
  openLink(url: string): void;
  setHeaderColor(color: string): void;
  setBackgroundColor(color: string): void;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: WebApp };
  }
}

/** Telegram ichida ochilganmi (initData bor). Oddiy brauzerda — dev rejim. */
export function getWebApp(): WebApp | undefined {
  const wa = window.Telegram?.WebApp;
  return wa && wa.initData ? wa : undefined;
}

export const tg = {
  haptic(type: 'error' | 'success' | 'warning') {
    getWebApp()?.HapticFeedback.notificationOccurred(type);
  },
  confirm(message: string): Promise<boolean> {
    const wa = getWebApp();
    if (!wa) return Promise.resolve(window.confirm(message));
    return new Promise((resolve) => wa.showConfirm(message, resolve));
  },
  alert(message: string): Promise<void> {
    const wa = getWebApp();
    if (!wa) {
      window.alert(message);
      return Promise.resolve();
    }
    return new Promise((resolve) => wa.showAlert(message, () => resolve()));
  },
  /** Telegram ichki QR skaneri. Mos kelgan matn topilganda resolve bo'ladi. */
  scanQr(text: string, accept: (raw: string) => string | null): Promise<string | null> {
    const wa = getWebApp();
    if (!wa || !wa.isVersionAtLeast('6.4')) return Promise.resolve(null);
    return new Promise((resolve) => {
      wa.showScanQrPopup({ text }, (raw) => {
        const value = accept(raw);
        if (value) {
          resolve(value);
          return true; // popup yopiladi
        }
        return false;
      });
    });
  },
  canScanQr(): boolean {
    const wa = getWebApp();
    return Boolean(wa?.isVersionAtLeast('6.4'));
  },
  /** Tashqi sahifa (to'lov): Telegram ichki brauzerida yoki yangi oynada */
  openLink(url: string) {
    const wa = getWebApp();
    if (wa) wa.openLink(url);
    else window.open(url, '_blank', 'noopener');
  },
  requestContact(): Promise<RequestContactResult | null> {
    const wa = getWebApp();
    if (!wa || !wa.isVersionAtLeast('6.9')) return Promise.resolve(null);
    return new Promise((resolve) => wa.requestContact((_sent, result) => resolve(result ?? null)));
  },
};
