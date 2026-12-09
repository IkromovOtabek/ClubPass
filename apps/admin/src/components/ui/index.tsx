'use client';

import {
  forwardRef,
  useEffect,
  useRef,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { Inbox, X, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';

// shadcn/ui uslubidagi minimal komponentlar (Tailwind)

const buttonVariants = {
  default: 'bg-primary text-primary-foreground shadow-sm shadow-primary/25 hover:bg-primary/90',
  secondary: 'bg-muted text-foreground hover:bg-muted/70',
  outline: 'border border-border bg-card hover:bg-muted',
  ghost: 'hover:bg-muted',
  danger: 'bg-danger text-white hover:bg-danger/90',
  success: 'bg-success text-white hover:bg-success/90',
  // Amal tugmalari: tiniq rangli fon, oq ikonka va yozuv (rang — amal ma'nosi)
  emerald: 'bg-emerald-500 text-white shadow-sm shadow-emerald-500/30 hover:bg-emerald-600',
  green: 'bg-green-500 text-white shadow-sm shadow-green-500/30 hover:bg-green-600',
  amber: 'bg-amber-500 text-white shadow-sm shadow-amber-500/30 hover:bg-amber-600',
  orange: 'bg-orange-500 text-white shadow-sm shadow-orange-500/30 hover:bg-orange-600',
  sky: 'bg-sky-500 text-white shadow-sm shadow-sky-500/30 hover:bg-sky-600',
  blue: 'bg-blue-500 text-white shadow-sm shadow-blue-500/30 hover:bg-blue-600',
  violet: 'bg-violet-500 text-white shadow-sm shadow-violet-500/30 hover:bg-violet-600',
  pink: 'bg-pink-500 text-white shadow-sm shadow-pink-500/30 hover:bg-pink-600',
  red: 'bg-red-500 text-white shadow-sm shadow-red-500/30 hover:bg-red-600',
  slate: 'bg-slate-500 text-white shadow-sm shadow-slate-500/30 hover:bg-slate-600',
} as const;
export type ButtonVariant = keyof typeof buttonVariants;

/** Kichik tiniq rangli ikonka plitkasi (menyu qatorlari uchun) — Button rang variantlari bilan bir xil */
export const actionChip = {
  emerald: 'bg-emerald-500',
  green: 'bg-green-500',
  amber: 'bg-amber-500',
  orange: 'bg-orange-500',
  sky: 'bg-sky-500',
  blue: 'bg-blue-500',
  violet: 'bg-violet-500',
  pink: 'bg-pink-500',
  red: 'bg-red-500',
  slate: 'bg-slate-500',
} as const;
export type ActionColor = keyof typeof actionChip;

const buttonSizes = {
  sm: 'h-8 px-3 text-sm',
  md: 'h-9 px-4 text-sm',
  lg: 'h-11 px-6',
  icon: 'h-8 w-8',
} as const;

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof buttonVariants;
  size?: keyof typeof buttonSizes;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = 'default', size = 'md', loading, disabled, children, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-lg font-semibold whitespace-nowrap transition-colors',
        'focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
        'disabled:pointer-events-none disabled:opacity-50',
        buttonVariants[variant],
        buttonSizes[size],
        className,
      )}
      {...props}
    >
      {loading && (
        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
      )}
      {children}
    </button>
  );
});

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...props }, ref) {
    return (
      <input
        ref={ref}
        className={cn(
          'border-border bg-card h-9 w-full rounded-lg border px-3 text-sm',
          'placeholder:text-muted-foreground focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
          'disabled:opacity-50',
          className,
        )}
        {...props}
      />
    );
  },
);

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'border-border bg-card h-9 w-full rounded-lg border px-2 text-sm',
        'focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
        className,
      )}
      {...props}
    />
  );
}

export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn('flex flex-col gap-1.5 text-sm', className)}>
      <span className="font-medium">{label}</span>
      {children}
      {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
      {error && <span className="text-danger text-xs">{error}</span>}
    </label>
  );
}

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'border-border bg-card rounded-xl border shadow-[0_1px_2px_rgb(16_24_40/0.04)]',
        className,
      )}
      {...props}
    />
  );
}

/** Rangli ikonka foni (statistika, sarlavhalar) */
export const tones = {
  primary: 'bg-primary/12 text-primary',
  success: 'bg-success/12 text-success',
  warning: 'bg-warning/15 text-warning-foreground',
  danger: 'bg-danger/12 text-danger',
  violet: 'bg-violet-500/12 text-violet-600 dark:text-violet-400',
  sky: 'bg-sky-500/12 text-sky-600 dark:text-sky-400',
  amber: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  emerald: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
  pink: 'bg-pink-500/12 text-pink-600 dark:text-pink-400',
  teal: 'bg-teal-500/12 text-teal-600 dark:text-teal-400',
  orange: 'bg-orange-500/12 text-orange-600 dark:text-orange-400',
  neutral: 'bg-muted text-muted-foreground',
} as const;
export type Tone = keyof typeof tones;

export function IconTile({
  icon: Icon,
  tone = 'primary',
  size = 'md',
}: {
  icon: LucideIcon;
  tone?: Tone;
  size?: 'sm' | 'md';
}) {
  return (
    <div
      className={cn(
        'grid shrink-0 place-items-center',
        size === 'sm' ? 'h-8 w-8 rounded-lg' : 'h-11 w-11 rounded-xl',
        tones[tone],
      )}
    >
      <Icon className={size === 'sm' ? 'h-4 w-4' : 'h-5 w-5'} />
    </div>
  );
}

export function CardHeader({
  title,
  icon,
  tone,
  action,
  className,
  children,
}: {
  title: ReactNode;
  icon?: LucideIcon;
  tone?: Tone;
  action?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={cn('flex items-start justify-between gap-3 px-5 pt-4 pb-3', className)}>
      <div className="flex items-center gap-3">
        {icon && <IconTile icon={icon} tone={tone} size="sm" />}
        <div>
          <h2 className="text-base font-bold">{title}</h2>
          {children}
        </div>
      </div>
      {action}
    </div>
  );
}

/** Ko'rsatkich kartochkasi: ikonka, nom, katta qiymat va izoh */
export function StatCard({
  icon,
  tone = 'primary',
  label,
  value,
  hint,
}: {
  icon: LucideIcon;
  tone?: Tone;
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <Card className="flex items-start gap-4 p-4">
      <IconTile icon={icon} tone={tone} />
      <div className="min-w-0">
        <div className="text-muted-foreground truncate text-sm font-medium">{label}</div>
        <div className="tabular mt-0.5 text-2xl leading-tight font-extrabold">{value}</div>
        {hint && <div className="text-muted-foreground mt-1 text-xs">{hint}</div>}
      </div>
    </Card>
  );
}

const badgeTones = {
  neutral: 'bg-muted text-muted-foreground',
  green: 'bg-success/12 text-success',
  blue: 'bg-primary/15 text-primary',
  amber: 'bg-warning/15 text-warning-foreground',
  red: 'bg-danger/12 text-danger',
} as const;

export function Badge({
  tone = 'neutral',
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { tone?: keyof typeof badgeTones }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold',
        badgeTones[tone],
        className,
      )}
      {...props}
    />
  );
}

/** Modal oyna (native <dialog>: fokus va Esc brauzer tomonidan boshqariladi) */
export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={cn(
        'bg-card text-foreground m-auto w-[calc(100%-2rem)] max-w-md rounded-xl p-0 shadow-xl backdrop:bg-black/40',
        className,
      )}
    >
      {open && (
        <div className="flex flex-col">
          <div className="flex items-center justify-between px-5 pt-4 pb-2">
            <h3 className="text-base font-semibold">{title}</h3>
            <button
              type="button"
              onClick={onClose}
              className="text-muted-foreground hover:text-foreground rounded p-1"
              aria-label="Yopish"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="px-5 pb-4">{children}</div>
          {footer && (
            <div className="border-border flex justify-end gap-2 border-t px-5 py-3">{footer}</div>
          )}
        </div>
      )}
    </dialog>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'text-muted-foreground flex items-center justify-center gap-2 py-10 text-sm',
        className,
      )}
    >
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="text-muted-foreground flex flex-col items-center gap-3 py-16 text-center text-sm">
      <div className="bg-muted grid h-14 w-14 place-items-center rounded-2xl">
        <Inbox className="h-6 w-6" />
      </div>
      {children}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="border-danger/30 bg-danger/5 text-danger flex items-center justify-between gap-3 rounded-md border px-4 py-3 text-sm">
      <span>{error instanceof Error ? error.message : String(error)}</span>
      {onRetry && (
        <Button size="sm" variant="outline" onClick={onRetry}>
          ↻
        </Button>
      )}
    </div>
  );
}

export function PageHeader({
  title,
  icon: Icon,
  actions,
}: {
  title: string;
  icon?: LucideIcon;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        {Icon && (
          <div className="from-primary shadow-primary/25 grid h-10 w-10 place-items-center rounded-xl bg-linear-to-br to-violet-500 text-white shadow-md">
            <Icon className="h-5 w-5" />
          </div>
        )}
        <h1 className="text-2xl font-extrabold">{title}</h1>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50',
        checked ? 'bg-success' : 'bg-muted-foreground/30',
      )}
    >
      <span
        className={cn(
          'inline-block h-4 w-4 rounded-full bg-white shadow transition-transform',
          checked ? 'translate-x-4' : 'translate-x-0.5',
        )}
      />
    </button>
  );
}
