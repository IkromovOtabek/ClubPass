'use client';

import { useState } from 'react';
import Link from 'next/link';
import { BookOpen, Check, ChevronDown, Clock, Copy, Info } from 'lucide-react';
import { useGuideSteps, type GuideStep } from '@/lib/guide';
import { cn } from '@/lib/cn';
import { t, type TextKey } from '@/i18n';
import { Badge, Card, PageHeader, Spinner } from '@/components/ui';

/**
 * Klubni noldan ulash qo'llanmasi: qadamlar klubning joriy holatidan avtomatik belgilanadi
 * (`useGuideSteps`), har qadamda taxminiy vaqt.
 */
export default function GuidePage() {
  const { steps, ready, doneCount, autoCount, totalMinutes } = useGuideSteps();
  const firstOpen = steps.find((s) => s.done === false)?.n ?? null;
  if (!ready) return <Spinner />;

  return (
    <>
      <PageHeader title={t('guide.title')} icon={BookOpen} />
      <Card className="mb-6 flex flex-wrap items-center gap-5 p-5">
        <div className="min-w-0 flex-1">
          <div className="text-lg font-bold">{t('guide.intro')}</div>
          <p className="text-muted-foreground mt-1 text-sm">{t('guide.introHint')}</p>
          <p className="text-muted-foreground mt-1 flex items-center gap-1 text-sm font-medium">
            <Clock className="h-3.5 w-3.5" />
            {t('guide.total', { n: totalMinutes })}
          </p>
        </div>
        <div className="w-full max-w-xs">
          <div className="flex justify-between text-sm font-semibold">
            <span>{t('guide.progress')}</span>
            <span className="tabular">
              {doneCount} / {autoCount}
            </span>
          </div>
          <div className="bg-muted mt-2 h-2.5 overflow-hidden rounded-full">
            <div
              className="from-primary h-full rounded-full bg-linear-to-r to-violet-500 transition-all"
              style={{ width: `${(doneCount / autoCount) * 100}%` }}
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

function StepCard({ step, defaultOpen }: { step: GuideStep; defaultOpen: boolean }) {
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
        {step.minutes && (
          <span className="text-muted-foreground hidden shrink-0 text-xs sm:inline">
            {t('guide.minutes', { n: step.minutes })}
          </span>
        )}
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
