'use client';

import { useState } from 'react';
import Link from 'next/link';
import { BookOpen, Check, ChevronDown, Copy, Info } from 'lucide-react';
import { useClub } from '@/lib/club';
import { useGames, usePcs, useTariffs, useZones } from '@/lib/queries';
import { cn } from '@/lib/cn';
import { t, type TextKey } from '@/i18n';
import { Badge, Card, PageHeader } from '@/components/ui';

/** Agentlar ulanadigan API manzili (o'rnatish buyrug'ida ko'rsatiladi) */
const API_URL = process.env.NEXT_PUBLIC_API_WS_URL ?? 'http://localhost:4000';

interface Step {
  n: number;
  /** true/false — klub holatidan aniqlanadi; null — qo'lda bajariladigan (ma'lumot) */
  done: boolean | null;
  link?: { href: string; label: TextKey };
  code?: string;
}

/**
 * Klubni noldan ulash qo'llanmasi: qadamlar klubning joriy holatidan avtomatik belgilanadi
 * (zonalar, tariflar, kompyuterlar, agentlar, MAC, o'yinlar).
 */
export default function GuidePage() {
  const { club } = useClub();
  const zones = useZones();
  const tariffs = useTariffs();
  const pcs = usePcs();
  const games = useGames();
  const list = pcs.data ?? [];

  const steps: Step[] = [
    {
      n: 1,
      done: !!club.address && club.hasAgentPin,
      link: { href: '/settings', label: 'nav.settings' },
    },
    {
      n: 2,
      done: (zones.data?.length ?? 0) > 0 && (tariffs.data?.length ?? 0) > 0,
      link: { href: '/settings', label: 'nav.settings' },
    },
    { n: 3, done: list.length > 0, link: { href: '/settings', label: 'nav.settings' } },
    { n: 4, done: null },
    {
      n: 5,
      done: list.some((p) => p.hasAgent),
      link: { href: '/settings', label: 'nav.settings' },
      code:
        'cd $HOME\\Downloads\\ClubPassAgent-win-x64\nGet-ChildItem | Unblock-File\npowershell -ExecutionPolicy Bypass -File .\\install.ps1 -Server ' +
        API_URL +
        ' -Code <KOD>',
    },
    {
      n: 6,
      done: list.some((p) => p.status !== 'OFFLINE'),
      link: { href: '/hall', label: 'nav.hall' },
    },
    {
      n: 7,
      done: list.some((p) => !!p.macAddress),
      link: { href: '/settings', label: 'nav.settings' },
    },
    { n: 8, done: (games.data?.length ?? 0) > 0, link: { href: '/games', label: 'nav.games' } },
    { n: 9, done: null },
    { n: 10, done: null, link: { href: '/cash', label: 'nav.cash' } },
    { n: 11, done: null },
  ];
  const auto = steps.filter((s) => s.done !== null);
  const doneCount = auto.filter((s) => s.done).length;
  const firstOpen = steps.find((s) => s.done === false)?.n ?? null;

  return (
    <>
      <PageHeader title={t('guide.title')} icon={BookOpen} />
      <Card className="mb-6 flex flex-wrap items-center gap-5 p-5">
        <div className="min-w-0 flex-1">
          <div className="text-lg font-bold">{t('guide.intro')}</div>
          <p className="text-muted-foreground mt-1 text-sm">{t('guide.introHint')}</p>
        </div>
        <div className="w-full max-w-xs">
          <div className="flex justify-between text-sm font-semibold">
            <span>{t('guide.progress')}</span>
            <span className="tabular">
              {doneCount} / {auto.length}
            </span>
          </div>
          <div className="bg-muted mt-2 h-2.5 overflow-hidden rounded-full">
            <div
              className="from-primary h-full rounded-full bg-linear-to-r to-violet-500 transition-all"
              style={{ width: `${(doneCount / auto.length) * 100}%` }}
            />
          </div>
        </div>
      </Card>

      <div className="flex flex-col gap-3">
        {steps.map((s) => (
          <StepCard key={s.n} step={s} defaultOpen={s.n === firstOpen} />
        ))}
      </div>
    </>
  );
}

function StepCard({ step, defaultOpen }: { step: Step; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const [copied, setCopied] = useState(false);
  const key = `guide.s${step.n}` as const;
  const lines = t(`${key}.body` as TextKey).split('\n');

  return (
    <Card className={cn('overflow-hidden', step.done && 'border-success/40')}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-4 px-5 py-4 text-left"
      >
        <div
          className={cn(
            'grid h-9 w-9 shrink-0 place-items-center rounded-full text-sm font-black',
            step.done
              ? 'bg-success text-white'
              : step.done === null
                ? 'bg-muted text-muted-foreground'
                : 'bg-primary/12 text-primary',
          )}
        >
          {step.done ? <Check className="h-5 w-5" /> : step.n}
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-bold">{t(`${key}.title` as TextKey)}</div>
          <div className="text-muted-foreground truncate text-sm">
            {t(`${key}.summary` as TextKey)}
          </div>
        </div>
        {step.done !== null && (
          <Badge tone={step.done ? 'green' : 'amber'}>
            {step.done ? t('guide.done') : t('guide.todo')}
          </Badge>
        )}
        {step.done === null && (
          <Badge>
            <Info className="mr-1 h-3 w-3" />
            {t('guide.manual')}
          </Badge>
        )}
        <ChevronDown
          className={cn(
            'text-muted-foreground h-5 w-5 shrink-0 transition-transform',
            open && 'rotate-180',
          )}
        />
      </button>
      {open && (
        <div className="border-border flex flex-col gap-4 border-t px-5 py-4 pl-[4.5rem]">
          <ol className="flex list-decimal flex-col gap-2 pl-4 text-sm leading-relaxed">
            {lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ol>
          {step.code && (
            <div className="relative">
              <pre className="overflow-x-auto rounded-xl bg-[#0b1220] p-4 pr-12 font-mono text-xs leading-relaxed text-cyan-100">
                {step.code}
              </pre>
              <button
                type="button"
                title={t('guide.copy')}
                aria-label={t('guide.copy')}
                onClick={() => {
                  void navigator.clipboard?.writeText(step.code!).then(() => setCopied(true));
                }}
                className="absolute top-2 right-2 rounded-lg bg-white/10 p-2 text-white hover:bg-white/20"
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              </button>
            </div>
          )}
          {step.link && (
            <Link
              href={step.link.href}
              className="text-primary self-start text-sm font-semibold hover:underline"
            >
              {t('guide.goTo', { page: t(step.link.label) })} →
            </Link>
          )}
        </div>
      )}
    </Card>
  );
}
