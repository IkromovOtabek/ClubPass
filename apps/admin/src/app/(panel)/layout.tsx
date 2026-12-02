'use client';

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  Bell,
  BellOff,
  Gamepad2,
  History,
  LayoutGrid,
  LogOut,
  Menu as MenuIcon,
  Settings,
  ShoppingBag,
  UtensilsCrossed,
  Wallet,
  X,
} from 'lucide-react';
import { getToken, setToken } from '@/lib/api';
import { ClubProvider, useClub, useClubsQuery } from '@/lib/club';
import { RealtimeProvider, useRealtime } from '@/lib/realtime';
import type { StaffRole } from '@/lib/types';
import { cn } from '@/lib/cn';
import { t, type TextKey } from '@/i18n';
import { ErrorBox, Select, Spinner } from '@/components/ui';

const NAV: { href: string; label: TextKey; icon: typeof LayoutGrid; roles?: StaffRole[] }[] = [
  { href: '/hall', label: 'nav.hall', icon: LayoutGrid },
  { href: '/orders', label: 'nav.orders', icon: ShoppingBag },
  { href: '/cash', label: 'nav.cash', icon: Wallet },
  { href: '/sessions', label: 'nav.sessions', icon: History },
  { href: '/reports', label: 'nav.reports', icon: BarChart3, roles: ['OWNER', 'ADMIN'] },
  { href: '/games', label: 'nav.games', icon: Gamepad2 },
  { href: '/menu', label: 'nav.menu', icon: UtensilsCrossed },
  { href: '/settings', label: 'nav.settings', icon: Settings },
];

const noopSubscribe = () => () => {};

export default function PanelLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  // Serverda (SSR) token yo'q — faqat brauzerda o'qiladi, gidratsiya mos kelishi uchun
  const hasToken = useSyncExternalStore(
    noopSubscribe,
    () => !!getToken(),
    () => false,
  );
  useEffect(() => {
    if (!getToken()) router.replace('/login');
  }, [router]);
  if (!hasToken) return <Spinner className="h-screen" />;
  return <Authed>{children}</Authed>;
}

function Authed({ children }: { children: ReactNode }) {
  const clubs = useClubsQuery();
  if (clubs.isPending) return <Spinner className="h-screen" />;
  if (clubs.isError) {
    return (
      <div className="p-6">
        <ErrorBox error={clubs.error} onRetry={() => void clubs.refetch()} />
      </div>
    );
  }
  if (clubs.data.length === 0) {
    return <div className="text-muted-foreground p-10 text-center">{t('nav.noClub')}</div>;
  }
  return (
    <ClubProvider clubs={clubs.data}>
      <RealtimeProvider>
        <Shell>{children}</Shell>
      </RealtimeProvider>
    </ClubProvider>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const qc = useQueryClient();
  const { club, clubs, setClubId } = useClub();
  const { connected, sound, setSound } = useRealtime();
  const [open, setOpen] = useState(false);

  const logout = () => {
    setToken(null);
    qc.clear();
    router.replace('/login');
  };

  const nav = NAV.filter((n) => !n.roles || n.roles.includes(club.role));

  const sidebar = (
    <aside className="bg-sidebar flex h-full w-60 flex-col text-slate-300">
      <div className="px-5 pt-5 pb-4">
        <div className="text-lg font-bold text-white">{t('app.name')}</div>
        {clubs.length > 1 ? (
          <Select
            className="mt-2 border-slate-700 bg-slate-800 text-slate-100"
            value={club.id}
            onChange={(e) => setClubId(e.target.value)}
          >
            {clubs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        ) : (
          <div className="mt-1 truncate text-sm text-slate-400">{club.name}</div>
        )}
        <div className="mt-1 text-xs text-slate-500">{t(`role.${club.role}`)}</div>
      </div>
      <nav className="flex flex-1 flex-col gap-0.5 px-3">
        {nav.map((n) => {
          const active = pathname.startsWith(n.href);
          return (
            <Link
              key={n.href}
              href={n.href}
              onClick={() => setOpen(false)}
              className={cn(
                'flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors',
                active ? 'bg-white/10 text-white' : 'hover:bg-white/5 hover:text-white',
              )}
            >
              <n.icon className="h-4 w-4" />
              {t(n.label)}
            </Link>
          );
        })}
      </nav>
      <div className="flex flex-col gap-1 border-t border-white/10 p-3 text-sm">
        <div className="flex items-center justify-between px-3 py-1.5">
          <span className="flex items-center gap-2 text-xs">
            <span
              className={cn('h-2 w-2 rounded-full', connected ? 'bg-green-500' : 'bg-red-500')}
            />
            {connected ? t('nav.live') : t('nav.offline')}
          </span>
          <button
            type="button"
            onClick={() => setSound(!sound)}
            title={t('orders.sound')}
            aria-label={t('orders.sound')}
            className="rounded p-1 hover:bg-white/10"
          >
            {sound ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
          </button>
        </div>
        <button
          type="button"
          onClick={logout}
          className="flex items-center gap-3 rounded-md px-3 py-2 hover:bg-white/5 hover:text-white"
        >
          <LogOut className="h-4 w-4" />
          {t('nav.logout')}
        </button>
      </div>
    </aside>
  );

  return (
    <div className="flex min-h-screen">
      <div className="sticky top-0 hidden h-screen lg:block">{sidebar}</div>
      {open && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          {sidebar}
          <button
            type="button"
            className="flex-1 bg-black/40"
            onClick={() => setOpen(false)}
            aria-label={t('common.close')}
          />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-border bg-card sticky top-0 z-30 flex items-center gap-3 border-b px-4 py-3 lg:hidden">
          <button type="button" onClick={() => setOpen(true)} aria-label="Menyu">
            {open ? <X className="h-5 w-5" /> : <MenuIcon className="h-5 w-5" />}
          </button>
          <span className="font-semibold">{club.name}</span>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 lg:p-6">{children}</main>
      </div>
    </div>
  );
}
