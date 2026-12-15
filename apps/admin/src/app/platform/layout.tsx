'use client';

import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Building2,
  LayoutDashboard,
  LogOut,
  Monitor,
  ScrollText,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { getToken, setToken } from '@/lib/api';
import { useClubsQuery, useMe } from '@/lib/club';
import { t } from '@/i18n';
import { ErrorBox, Spinner } from '@/components/ui';
import { LanguageSwitch } from '@/components/locale';
import { Logo } from '@/components/logo';
import { cn } from '@/lib/cn';
import type { TextKey } from '@/i18n/uz';

const NAV: { href: string; label: TextKey; icon: LucideIcon; exact?: boolean }[] = [
  { href: '/platform', label: 'platform.nav.dashboard', icon: LayoutDashboard, exact: true },
  { href: '/platform/clubs', label: 'platform.nav.clubs', icon: Building2 },
  { href: '/platform/finance', label: 'platform.nav.finance', icon: Wallet },
  { href: '/platform/pcs', label: 'platform.nav.pcs', icon: Monitor },
  { href: '/platform/audit', label: 'platform.nav.audit', icon: ScrollText },
];

const noopSubscribe = () => () => {};

/** Platforma bo'limi (super admin): klubga bog'liq emas, o'z sarlavhasi bilan. */
export default function PlatformLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const hasToken = useSyncExternalStore(
    noopSubscribe,
    () => !!getToken(),
    () => false,
  );
  useEffect(() => {
    if (!getToken()) router.replace('/login');
  }, [router]);
  if (!hasToken) return <Spinner className="h-screen" />;
  return <Gate>{children}</Gate>;
}

function Gate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const qc = useQueryClient();
  const me = useMe();
  const clubs = useClubsQuery();
  const logout = () => {
    setToken(null);
    qc.clear();
    router.replace('/login');
  };

  return (
    <div className="min-h-screen">
      <header className="border-border bg-card sticky top-0 z-30 flex items-center gap-4 border-b px-4 py-3 lg:px-8">
        <Logo className="text-lg" />
        <span className="bg-primary/12 text-primary rounded-md px-2 py-0.5 text-xs font-bold tracking-wide uppercase">
          {t('nav.platform')}
        </span>
        <div className="ml-auto flex items-center gap-2 text-sm">
          {(clubs.data?.length ?? 0) > 0 && (
            <Link
              href="/hall"
              className="hover:bg-muted text-muted-foreground hover:text-foreground flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium"
            >
              <ArrowLeft className="h-4 w-4" />
              <span className="hidden sm:inline">{t('nav.backToClub')}</span>
            </Link>
          )}
          <LanguageSwitch />
          <button
            type="button"
            onClick={logout}
            className="hover:bg-muted text-muted-foreground hover:text-foreground flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium"
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">{t('nav.logout')}</span>
          </button>
        </div>
      </header>
      {me.data?.isSuperAdmin && (
        <nav className="border-border bg-card/80 sticky top-[57px] z-20 border-b backdrop-blur">
          <div className="flex gap-1 overflow-x-auto px-4 lg:px-8">
            {NAV.map((n) => {
              const active = n.exact ? pathname === n.href : pathname.startsWith(n.href);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  className={cn(
                    'flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-semibold transition-colors',
                    active
                      ? 'border-primary text-primary'
                      : 'text-muted-foreground hover:text-foreground border-transparent',
                  )}
                >
                  <n.icon className="h-4 w-4" />
                  {t(n.label)}
                </Link>
              );
            })}
          </div>
        </nav>
      )}
      <main className="w-full px-4 py-6 lg:px-8 2xl:px-10">
        {me.isPending ? (
          <Spinner className="h-60" />
        ) : me.isError ? (
          <ErrorBox error={me.error} onRetry={() => void me.refetch()} />
        ) : !me.data.isSuperAdmin ? (
          <p className="text-muted-foreground mt-16 text-center">{t('platform.forbidden')}</p>
        ) : (
          children
        )}
      </main>
    </div>
  );
}
