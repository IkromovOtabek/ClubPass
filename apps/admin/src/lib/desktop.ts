/**
 * Desktop ilova (`apps/desktop`, Electron) ko'prigi. Panel desktop qobig'ida ochilganda preload
 * `window.clubpassDesktop`ni beradi; oddiy brauzerda yo'q — chaqiruvlar jim o'tadi.
 */

interface DesktopBridge {
  isDesktop: true;
  wake?(mac: string): Promise<boolean>;
  notify(title: string, body: string): void;
}

function bridge(): DesktopBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { clubpassDesktop?: DesktopBridge }).clubpassDesktop;
}

export function isDesktopApp(): boolean {
  return bridge()?.isDesktop === true;
}

export function canRelayWake(): boolean {
  return typeof bridge()?.wake === 'function';
}

export async function desktopWake(mac: string): Promise<boolean> {
  try {
    return (await bridge()?.wake?.(mac)) === true;
  } catch {
    return false;
  }
}

/** Tizim bildirishnomasi (oyna yashirin yoki fokussiz bo'lsa qobiq ko'rsatadi; ovozni panel o'zi chaladi) */
export function desktopNotify(body: string, title = 'ClubPass'): void {
  try {
    bridge()?.notify(title, body);
  } catch {
    // Qobiq bilan aloqa uzilgan — jim
  }
}
