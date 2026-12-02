import { useId } from 'react';
import { cn } from '@/lib/cn';

/**
 * ClubPass belgisi: "C" halqasi (klub) ichida QR modul, ochiq tomondan chiqayotgan
 * "pass" moduli — skanerlab kirish g'oyasi. Gradient: moviy (#00D4FF) → binafsha (#7C3AED).
 */
export function LogoMark({ className, mono = false }: { className?: string; mono?: boolean }) {
  const id = useId();
  const bg = mono ? 'currentColor' : 'url(#' + id + ')';
  return (
    <svg viewBox="0 0 64 64" className={cn('h-8 w-8 shrink-0', className)} aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#00D4FF" />
          <stop offset="0.55" stopColor="#3B6BFF" />
          <stop offset="1" stopColor="#7C3AED" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill={bg} />
      {/* yuqori yorug'lik — chuqurlik uchun */}
      {!mono && <rect width="64" height="32" rx="16" fill="#fff" opacity="0.08" />}
      <path
        d="M44.4 19.6A17.5 17.5 0 1 0 44.4 44.4"
        fill="none"
        stroke="#fff"
        strokeWidth="7"
        strokeLinecap="round"
      />
      <rect
        x="25.5"
        y="25.5"
        width="13"
        height="13"
        rx="3.2"
        fill="none"
        stroke="#fff"
        strokeWidth="3"
      />
      <rect x="30" y="30" width="4" height="4" rx="1" fill="#fff" />
      <rect x="48" y="29" width="6" height="6" rx="1.6" fill="#fff" opacity="0.9" />
    </svg>
  );
}

/** Belgi + "ClubPass" yozuvi ("Pass" — gradient) */
export function Logo({ className, markClassName }: { className?: string; markClassName?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2 font-extrabold tracking-tight', className)}>
      <LogoMark className={markClassName} />
      <span>
        Club
        <span className="bg-linear-to-r from-[#00B8E6] to-[#7C3AED] bg-clip-text text-transparent">
          Pass
        </span>
      </span>
    </span>
  );
}
