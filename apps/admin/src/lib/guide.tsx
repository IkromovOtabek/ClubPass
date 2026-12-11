'use client';

import { useSyncExternalStore } from 'react';
import Link from 'next/link';
import { Rocket, X } from 'lucide-react';
import { useClub } from './club';
import { useGames, usePcs, useTariffs, useZones } from './queries';
import { t, type TextKey } from '@/i18n';
import { Button } from '@/components/ui';

/** Agentlar ulanadigan API manzili (o'rnatish buyrug'ida ko'rsatiladi) */
const API_URL = process.env.NEXT_PUBLIC_API_WS_URL ?? 'http://localhost:4000';

export interface GuideStep {
  n: number;
  /** true/false — klub holatidan aniqlanadi; null — qo'lda bajariladigan (ma'lumot) */
  done: boolean | null;
  /** Taxminiy vaqt, daqiqa (server sozlamasi kabi klub egasiga bog'liq bo'lmagan qadamlarda yo'q) */
  minutes?: number;
  link?: { href: string; label: TextKey };
  code?: string;
}

/**
 * Klubni noldan ulash qadamlari: holat klubning joriy ma'lumotlaridan avtomatik aniqlanadi
 * (zonalar, tariflar, agentli kompyuterlar, MAC, o'yinlar). Qo'llanma va Zal eslatmasi uchun umumiy.
 */
export function useGuideSteps() {
  const { club } = useClub();
  const zones = useZones();
  const tariffs = useTariffs();
  const pcs = usePcs();
  const games = useGames();
  const list = pcs.data ?? [];
  // Hammasi yuklanmaguncha (yoki xato bo'lsa) holat noma'lum — qadamlar "bajarilmagan" deb ko'rinmasin
  const ready = zones.isSuccess && tariffs.isSuccess && pcs.isSuccess && games.isSuccess;

  const steps: GuideStep[] = [
    {
      n: 1,
      done: !!club.address && club.hasAgentPin,
      minutes: 5,
      link: { href: '/settings', label: 'nav.settings' },
    },
    {
      n: 2,
      done: (zones.data?.length ?? 0) > 0 && (tariffs.data?.length ?? 0) > 0,
      minutes: 10,
      link: { href: '/settings', label: 'nav.settings' },
    },
    { n: 3, done: null, minutes: 15 },
    {
      n: 4,
      done: null,
      minutes: 10,
      link: { href: '/connect', label: 'nav.connect' },
      code:
        'cd $HOME\\Downloads\\ClubPassAgent-win-x64\nGet-ChildItem | Unblock-File\npowershell -ExecutionPolicy Bypass -File .\\install.ps1 -Server ' +
        API_URL,
    },
    {
      n: 5,
      done: list.some((p) => p.hasAgent),
      minutes: 3,
      link: { href: '/connect', label: 'nav.connect' },
    },
    {
      n: 6,
      done: list.some((p) => p.status !== 'OFFLINE'),
      minutes: 3,
      link: { href: '/hall', label: 'nav.hall' },
    },
    {
      n: 7,
      done: list.some((p) => !!p.macAddress),
      minutes: 10,
      link: { href: '/settings', label: 'nav.settings' },
    },
    {
      n: 8,
      done: (games.data?.length ?? 0) > 0,
      minutes: 10,
      link: { href: '/games', label: 'nav.games' },
    },
    { n: 9, done: null },
    { n: 10, done: null, minutes: 10, link: { href: '/cash', label: 'nav.cash' } },
    { n: 11, done: null },
    // ClubPass'ni kompyuterdan butunlay olib tashlash (sotish yoki voz kechish)
    {
      n: 12,
      done: null,
      link: { href: '/hall', label: 'nav.hall' },
      code: "# install.ps1 bilan o'rnatilgan bo'lsa (agent papkasida):\npowershell -ExecutionPolicy Bypass -File .\\install.ps1 -Uninstall\n# Mijoz akkaunti yaratilgan bo'lsa:\nRemove-LocalUser ClubPass\nRemove-Item C:\\Users\\ClubPass -Recurse -Force",
    },
  ];
  const auto = steps.filter((s) => s.done !== null);
  const doneCount = auto.filter((s) => s.done).length;
  const next = steps.find((s) => s.done === false) ?? null;
  const totalMinutes = steps.reduce((sum, s) => sum + (s.minutes ?? 0), 0);
  return { steps, ready, doneCount, autoCount: auto.length, next, totalMinutes };
}

const hiddenListeners = new Set<() => void>();
const hiddenInMemory = new Set<string>();

function subscribeHidden(cb: () => void) {
  hiddenListeners.add(cb);
  return () => hiddenListeners.delete(cb);
}

function readHidden(key: string): boolean {
  if (hiddenInMemory.has(key)) return true;
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function hideBanner(key: string) {
  hiddenInMemory.add(key);
  try {
    localStorage.setItem(key, '1');
  } catch {
    // brauzer xotirasi yopiq — faqat shu sessiya uchun
  }
  hiddenListeners.forEach((l) => l());
}

/**
 * Zal tepasidagi sozlash eslatmasi (faqat egasi/admin uchun): avtomatik tekshiriladigan qadamlar
 * tugamaguncha keyingi qadamni ko'rsatadi. Yashirilsa — shu klub uchun brauzerda eslab qolinadi.
 */
export function GuideBanner() {
  const { club, isManager } = useClub();
  const { ready, doneCount, autoCount, next } = useGuideSteps();
  const storageKey = 'clubpass.guideBanner.hidden.' + club.id;
  // Serverda va birinchi chizishda yashirin (hydration), keyin brauzer xotirasidan
  const hidden = useSyncExternalStore(
    subscribeHidden,
    () => readHidden(storageKey),
    () => true,
  );

  if (!isManager || !ready || hidden || !next) return null;
  return (
    <div className="border-primary/30 bg-primary/5 mb-6 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-sm">
      <Rocket className="text-primary h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">
          {t('guide.banner.title', { done: doneCount, total: autoCount })}
        </div>
        <div className="text-muted-foreground truncate">
          {t('guide.banner.next', { step: t(`guide.s${next.n}.title` as TextKey) })}
        </div>
      </div>
      <Link href="/guide">
        <Button size="sm">{t('guide.banner.open')}</Button>
      </Link>
      <Button
        size="icon"
        variant="red"
        aria-label={t('guide.banner.hide')}
        title={t('guide.banner.hide')}
        onClick={() => hideBanner(storageKey)}
      >
        <X className="h-4 w-4" />
      </Button>
    </div>
  );
}
