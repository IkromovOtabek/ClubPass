'use client';

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  BookOpen,
  Bell,
  BellOff,
  Building2,
  CalendarClock,
  Cctv,
  Clock,
  Gamepad2,
  Globe,
  KeyRound,
  Lock,
  History,
  LayoutGrid,
  LogOut,
  Megaphone,
  GalleryHorizontalEnd,
  MessageCircle,
  Menu as MenuIcon,
  MonitorUp,
  ScrollText,
  Settings,
  ShoppingBag,
  UtensilsCrossed,
  Wallet,
  X,
} from 'lucide-react';
import { getToken, setToken } from '@/lib/api';
import {
  ClubProvider,
  isClubUsable,
  trialDaysLeft,
  useClub,
  useClubsQuery,
  useMe,
} from '@/lib/club';
import { RealtimeProvider, useRealtime } from '@/lib/realtime';
import type { StaffRole } from '@/lib/types';
import { cn } from '@/lib/cn';
import { t, type TextKey } from '@/i18n';
import { Button, ErrorBox, Select, Spinner } from '@/components/ui';
import { IdleLock } from '@/components/idle-lock';
import { LanguageSwitch } from '@/components/locale';
import { SecurityCard } from '@/components/security-card';
import { DesktopDownload } from '@/components/desktop-download';
import { LicenseCard } from '@/components/license-card';
import { LICENSE_WARN_DAYS } from '@clubpass/shared';
import { useLocalServer, useOffline } from '@/lib/local-server';
import { GlavniyBanner } from '@/components/glavniy';
import { Logo } from '@/components/logo';
import { ThemeSwitch } from '@/components/theme';
import { AccessCodeDialog } from './cash/access-codes';
import { useShift } from '@/lib/queries';
import { formatSum } from '@/lib/money';

const NAV: {
  href: string;
  label: TextKey;
  icon: typeof LayoutGrid;
  roles?: StaffRole[];
}[] = [
  { href: '/hall', label: 'nav.hall', icon: LayoutGrid },
  { href: '/orders', label: 'nav.orders', icon: ShoppingBag },
  { href: '/bookings', label: 'nav.bookings', icon: CalendarClock },
  { href: '/news', label: 'nav.news', icon: Megaphone },
  { href: '/banners', label: 'nav.banners', icon: GalleryHorizontalEnd },
  { href: '/chat', label: 'nav.chat', icon: MessageCircle },
  { href: '/cameras', label: 'nav.cameras', icon: Cctv, roles: ['OWNER', 'ADMIN'] },
  { href: '/cash', label: 'nav.cash', icon: Wallet },
  { href: '/sessions', label: 'nav.sessions', icon: History },
  {
    href: '/reports',
    label: 'nav.reports',
    icon: BarChart3,
    roles: ['OWNER', 'ADMIN'],
  },
  { href: '/games', label: 'nav.games', icon: Gamepad2 },
  { href: '/menu', label: 'nav.menu', icon: UtensilsCrossed },
  {
    href: '/connect',
    label: 'nav.connect',
    icon: MonitorUp,
    roles: ['OWNER', 'ADMIN'],
  },
  {
    href: '/audit',
    label: 'nav.audit',
    icon: ScrollText,
    roles: ['OWNER', 'ADMIN'],
  },
  { href: '/settings', label: 'nav.settings', icon: Settings },
  { href: '/guide', label: 'nav.guide', icon: BookOpen },
  {
    href: '/branches',
    label: 'nav.branches',
    icon: Building2,
    roles: ['OWNER', 'ADMIN'],
  },
];

/** Klub bloklangan bo'lsa ham ochiladigan sahifalar (boshqa filialga o'tish uchun) */
const ALWAYS_OPEN = ['/branches'];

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
  const router = useRouter();
  const clubs = useClubsQuery();
  const me = useMe();
  const platformOnly = clubs.data?.length === 0 && me.data?.isSuperAdmin === true;
  useEffect(() => {
    // Klubga bog'lanmagan super admin — to'g'ridan-to'g'ri platforma bo'limiga
    if (platformOnly) router.replace('/platform');
  }, [platformOnly, router]);
  if (clubs.isPending || (clubs.data?.length === 0 && me.isPending) || platformOnly) {
    return <Spinner className="h-screen" />;
  }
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
  const me = useMe();
  const offline = useOffline();
  const [open, setOpen] = useState(false);
  const [codeOpen, setCodeOpen] = useState(false);
  const usable = isClubUsable(club);
  const blocked = !usable && !ALWAYS_OPEN.some((p) => pathname.startsWith(p));
  const needs2fa = club.twoFactorSetupRequired && !ALWAYS_OPEN.some((p) => pathname.startsWith(p));

  const logout = () => {
    try {
      sessionStorage.removeItem('clubpass.admin.locked');
    } catch {
      // brauzer xotirasi yopiq
    }
    setToken(null);
    qc.clear();
    router.replace('/login');
  };

  const nav = NAV.filter((n) => !n.roles || n.roles.includes(club.role));

  const sidebar = (
    <aside className="bg-sidebar border-border text-muted-foreground flex h-full w-60 flex-col border-r">
      <div className="px-5 pt-5 pb-4">
        <div className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-foreground">
          <Logo markClassName="drop-shadow-[0_4px_10px_rgba(59,107,255,0.35)] arena:drop-shadow-[0_0_12px_rgba(34,227,255,0.55)]" />
        </div>
        {clubs.length > 1 ? (
          <Select className="mt-3" value={club.id} onChange={(e) => setClubId(e.target.value)}>
            {clubs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        ) : (
          <div className="text-foreground mt-3 truncate text-sm font-semibold">{club.name}</div>
        )}
        <div className="mt-0.5 flex items-center gap-1.5 text-xs">
          {t(`role.${club.role}`)}
          {club.accessState !== 'ACTIVE' && (
            <span
              className={cn(
                'rounded px-1.5 py-px text-[10px] font-semibold',
                usable ? 'bg-warning/15 text-warning-foreground' : 'bg-danger/12 text-danger',
              )}
            >
              {t(`access.${club.accessState}`)}
            </span>
          )}
        </div>
      </div>
      <div className="px-3 pb-3">
        <Button
          variant="violet"
          className="w-full"
          onClick={() => {
            setOpen(false);
            setCodeOpen(true);
          }}
        >
          <KeyRound className="h-4 w-4" />
          {t('nav.giveCode')}
        </Button>
      </div>
      <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-3">
        {nav.map((n) => {
          const active = pathname.startsWith(n.href);
          return (
            <Link
              key={n.href}
              href={n.href}
              onClick={() => setOpen(false)}
              className={cn(
                'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                active
                  ? 'bg-primary/10 text-primary arena:bg-primary/12 arena:shadow-[inset_0_0_0_1px_rgba(34,227,255,0.35),0_0_16px_rgba(34,227,255,0.12)]'
                  : 'hover:bg-muted hover:text-foreground',
              )}
            >
              <n.icon className="h-4 w-4" />
              {t(n.label)}
            </Link>
          );
        })}
        {me.data?.isSuperAdmin && (
          <Link
            href="/platform"
            onClick={() => setOpen(false)}
            className="hover:bg-muted hover:text-foreground mt-2 flex items-center gap-3 rounded-lg border border-dashed border-border px-3 py-2 text-sm font-medium"
          >
            <Globe className="h-4 w-4" />
            {t('nav.platform')}
          </Link>
        )}
      </nav>
      <ShiftCard />
      <div className="flex flex-col gap-1 border-border border-t p-3 text-sm">
        {!offline && <DesktopDownload />}
        <div className="flex items-center justify-between px-3 py-1.5">
          <span className="text-xs">{t('theme.label')}</span>
          <ThemeSwitch />
        </div>
        <div className="flex items-center justify-between px-3 py-1.5">
          <span className="text-xs">{t('lang.label')}</span>
          <LanguageSwitch />
        </div>
        <div className="flex items-center justify-between px-3 py-1.5">
          <span className="flex items-center gap-2 text-xs">
            <span className={cn('h-2 w-2 rounded-full', connected ? 'bg-success' : 'bg-danger')} />
            {connected ? t('nav.live') : t('nav.offline')}
          </span>
          <button
            type="button"
            onClick={() => setSound(!sound)}
            title={t('orders.sound')}
            aria-label={t('orders.sound')}
            className="hover:bg-muted hover:text-foreground rounded p-1"
          >
            {sound ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
          </button>
        </div>
        <button
          type="button"
          onClick={logout}
          className="hover:bg-muted hover:text-foreground flex items-center gap-3 rounded-lg px-3 py-2 font-medium"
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
            className="flex-1 bg-black/30"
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
        <LicenseBanner />
        <GlavniyBanner />
        {club.accessState === 'TRIAL' && <TrialBanner trialEndsAt={club.trialEndsAt} />}
        <main key={club.id} className="w-full flex-1 px-4 py-5 lg:px-8 lg:py-7 2xl:px-10">
          {blocked ? (
            <BlockedScreen state={club.accessState} />
          ) : needs2fa ? (
            <TwoFactorRequiredScreen />
          ) : (
            children
          )}
        </main>
      </div>
      {codeOpen && <AccessCodeDialog onClose={() => setCodeOpen(false)} />}
      <IdleLock onLogout={logout} />
    </div>
  );
}

/** Menyu pastida joriy kassa smenasi: kutilgan naqd (WS `shift` keshini yangilaydi) */
function ShiftCard() {
  const shift = useShift();
  if (shift.isPending || shift.isError) return null;
  const open = !!shift.data;
  return (
    <Link
      href="/cash"
      className="border-border bg-muted/40 hover:bg-muted mx-3 mb-3 block rounded-xl border px-3 py-2.5 arena:border-primary/25 arena:bg-primary/5"
    >
      <div className="flex items-center gap-2 text-xs">
        <span className={cn('h-2 w-2 rounded-full', open ? 'bg-success' : 'bg-warning')} />
        {open ? t('nav.shiftOpen') : t('nav.shiftClosed')}
      </div>
      {shift.data && (
        <>
          <div className="tabular text-foreground mt-1 font-[family-name:var(--font-display)] text-lg leading-tight font-bold">
            {formatSum(shift.data.expectedCash)}
          </div>
          <div className="text-xs">{t('nav.shiftCash')}</div>
        </>
      )}
    </Link>
  );
}

/** Klubda 2FA majburiy, joriy xodimda yoqilmagan — faqat sozlash kartasi ko'rinadi */
function TwoFactorRequiredScreen() {
  return (
    <div className="mx-auto mt-10 max-w-lg">
      <div className="mb-5 text-center">
        <div className="bg-primary/12 text-primary mx-auto grid h-14 w-14 place-items-center rounded-2xl">
          <Lock className="h-6 w-6" />
        </div>
        <h1 className="mt-5 text-xl font-extrabold">{t('security.requiredTitle')}</h1>
        <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
          {t('security.requiredText')}
        </p>
      </div>
      <SecurityCard compact />
    </div>
  );
}

/** Internetsiz server litsenziyasi tugashiga oz qolganda */
function LicenseBanner() {
  const license = useLocalServer().data?.license;
  if (license?.state !== 'VALID') return null;
  const days = trialDaysLeft(license.expiresAt);
  if (days === null || days > LICENSE_WARN_DAYS) return null;
  return (
    <div className="bg-warning/12 text-warning-foreground border-warning/30 flex items-center gap-2 border-b px-4 py-2 text-sm lg:px-8">
      <Clock className="h-4 w-4 shrink-0" />
      {t('license.expiring', { days })}
    </div>
  );
}

function TrialBanner({ trialEndsAt }: { trialEndsAt: string | null }) {
  const days = trialDaysLeft(trialEndsAt);
  if (days === null) return null;
  return (
    <div className="bg-warning/12 text-warning-foreground border-warning/30 flex items-center gap-2 border-b px-4 py-2 text-sm lg:px-8">
      <Clock className="h-4 w-4 shrink-0" />
      {days <= 1 ? t('access.trialLastDay') : t('access.trialBanner', { days })}
    </div>
  );
}

function BlockedScreen({ state }: { state: 'TRIAL_EXPIRED' | 'SUSPENDED' | 'TRIAL' | 'ACTIVE' }) {
  const key = state === 'SUSPENDED' ? 'SUSPENDED' : 'TRIAL_EXPIRED';
  return (
    <div className="mx-auto mt-16 max-w-md text-center">
      <div className="bg-danger/12 text-danger mx-auto grid h-14 w-14 place-items-center rounded-2xl">
        <Lock className="h-6 w-6" />
      </div>
      <h1 className="mt-5 text-xl font-extrabold">{t(`access.blockedTitle.${key}`)}</h1>
      <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
        {t('access.blockedText')}
      </p>
      <div className="mt-6">
        <LicenseCard />
      </div>
    </div>
  );
}
