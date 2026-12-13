'use client';

import { useRef, useState, useSyncExternalStore } from 'react';
import { Check, Copy, Download, Laptop, Monitor } from 'lucide-react';
import { t } from '@/i18n';
import { canRelayWake } from '@/lib/desktop';
import { Button, Dialog } from '@/components/ui';
import { clubpass, version } from '../../../desktop/package.json';

const installers = [
  {
    name: 'Windows',
    arch: 'x64 · .exe',
    file: `ClubPass-Admin-Setup-${version}.exe`,
    icon: Monitor,
  },
  {
    name: 'macOS',
    arch: 'Apple Silicon · .dmg',
    file: `ClubPass-Admin-${version}-arm64.dmg`,
    icon: Laptop,
  },
];
const subscribe = () => () => {};

export function DesktopDownload() {
  const address = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const installed = useSyncExternalStore(subscribe, canRelayWake, () => false);
  if (installed) return null;
  const origin = open ? window.location.origin : '';

  return (
    <>
      <Button
        type="button"
        className="w-full text-foreground"
        variant="outline"
        onClick={() => {
          setCopied(false);
          setOpen(true);
        }}
      >
        <Download className="h-4 w-4 text-primary" />
        {t('desktop.download')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={`ClubPass Admin · v${version}`}>
        <p className="text-muted-foreground mb-4 text-sm">{t('desktop.wakeHint')}</p>
        <div className="flex flex-col gap-2">
          {installers.map(({ name, arch, file, icon: Icon }) => (
            <a
              key={name}
              href={`${clubpass.updateUrl}/${file}`}
              className="group border-border hover:border-primary hover:bg-primary/5 focus-visible:ring-ring flex items-center gap-3 rounded-xl border p-3 transition-colors focus-visible:ring-2"
            >
              <span className="bg-primary/10 text-primary grid h-10 w-10 place-items-center rounded-lg">
                <Icon className="h-5 w-5" />
              </span>
              <span className="flex flex-col">
                <strong className="text-sm">{name}</strong>
                <span className="text-muted-foreground text-xs">{arch}</span>
              </span>
              <Download className="text-muted-foreground group-hover:text-primary ml-auto h-5 w-5" />
            </a>
          ))}
        </div>
        <p className="text-muted-foreground mt-5 mb-2 text-xs">{t('desktop.setup')}</p>
        <div className="bg-muted flex items-center gap-1 rounded-lg py-1 pr-1 pl-3">
          <code ref={address} className="flex-1 select-all text-xs break-all">
            {origin}
          </code>
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0"
            title={copied ? t('desktop.copied') : t('desktop.copy')}
            aria-label={copied ? t('desktop.copied') : t('desktop.copy')}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(origin);
                setCopied(true);
              } catch {
                // HTTP sahifada clipboard mavjud bo‘lmasligi mumkin.
                const el = address.current;
                if (el) window.getSelection()?.selectAllChildren(el);
              }
            }}
          >
            {copied ? <Check className="text-success h-4 w-4" /> : <Copy className="h-4 w-4" />}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
