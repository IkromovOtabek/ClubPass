// Server manzilini sozlash sahifasi (lokal fayl). Matnlar va amallar preload'dagi `clubpassSetup` orqali.
import type { DesktopTexts } from '../i18n';

interface SetupApi {
  get(): Promise<{ serverUrl: string; texts: DesktopTexts; version: string } | null>;
  test(url: string): Promise<{ ok: boolean; origin?: string; error?: 'invalid' | 'fail' }>;
  save(url: string): Promise<{ ok: boolean; origin?: string; error?: 'invalid' | 'fail' }>;
  retry(): Promise<void>;
}

const api = (window as unknown as { clubpassSetup: SetupApi }).clubpassSetup;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

async function init(): Promise<void> {
  const data = await api.get();
  if (!data) return;
  const t = data.texts;
  const offline = new URLSearchParams(location.search).has('offline');

  $('title').textContent = t.setupTitle;
  $('intro').textContent = t.setupIntro;
  $('label').textContent = t.setupLabel;
  $('save').textContent = t.setupSave;
  $('test').textContent = t.setupTest;
  $('retry').textContent = t.setupRetry;
  $('ver').textContent = `${t.appName} v${data.version}`;

  const input = $<HTMLInputElement>('url');
  input.value = data.serverUrl;
  input.focus();

  const msg = $('msg');
  const show = (text: string, kind: 'ok' | 'err' | 'warn' | '') => {
    msg.textContent = text;
    msg.className = 'msg ' + kind;
  };
  const insecureHint = () => {
    const v = input.value.trim();
    if (
      /^http:\/\//i.test(v) &&
      !/^http:\/\/(localhost|127\.0\.0\.1|[\w-]+\.localhost)(:|\/|$)/i.test(v)
    ) {
      show(t.setupInsecure, 'warn');
    } else if (msg.classList.contains('warn')) {
      show('', '');
    }
  };
  input.addEventListener('input', insecureHint);

  if (offline) {
    const banner = $('offline');
    banner.textContent = t.setupOffline;
    banner.style.display = 'block';
    $('retry').style.display = '';
    $('retry').addEventListener('click', () => void api.retry());
  }

  const busy = (on: boolean) => {
    $<HTMLButtonElement>('save').disabled = on;
    $<HTMLButtonElement>('test').disabled = on;
  };

  $('test').addEventListener('click', async () => {
    busy(true);
    show(t.setupTesting, '');
    const r = await api.test(input.value);
    busy(false);
    if (r.ok) show(t.setupOk, 'ok');
    else show(r.error === 'invalid' ? t.setupInvalid : t.setupFail, 'err');
  });

  $('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    busy(true);
    show(t.setupTesting, '');
    const probe = await api.test(input.value);
    if (!probe.ok) {
      busy(false);
      show(probe.error === 'invalid' ? t.setupInvalid : t.setupFail, 'err');
      return;
    }
    await api.save(input.value);
  });
}

void init();
