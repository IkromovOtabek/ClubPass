import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { getWebApp } from './telegram';

export type Route =
  | { name: 'home' }
  | { name: 'start'; token: string }
  | { name: 'wallet'; allowClubId?: string }
  | { name: 'history' }
  | { name: 'orders' }
  | { name: 'bookings' }
  | { name: 'book' }
  | { name: 'chats' }
  | { name: 'chat'; clubId: string; clubName: string };

interface RouterValue {
  route: Route;
  canGoBack: boolean;
  navigate(route: Route, opts?: { replace?: boolean }): void;
  back(): void;
}

const RouterContext = createContext<RouterValue | null>(null);

/** 4 sahifali ilova uchun oddiy stek-router; Telegram BackButton bilan bog'langan. */
export function RouterProvider({ initial, children }: { initial: Route[]; children: ReactNode }) {
  const [stack, setStack] = useState<Route[]>(initial);

  const navigate = useCallback((route: Route, opts?: { replace?: boolean }) => {
    setStack((s) => (opts?.replace ? [...s.slice(0, -1), route] : [...s, route]));
    window.scrollTo(0, 0);
  }, []);
  const back = useCallback(() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)), []);

  const canGoBack = stack.length > 1;
  useEffect(() => {
    const wa = getWebApp();
    if (!wa) return;
    if (canGoBack) wa.BackButton.show();
    else wa.BackButton.hide();
    wa.BackButton.onClick(back);
    return () => wa.BackButton.offClick(back);
  }, [canGoBack, back]);

  const value = useMemo(
    () => ({ route: stack[stack.length - 1]!, canGoBack, navigate, back }),
    [stack, canGoBack, navigate, back],
  );
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function useRouter(): RouterValue {
  const ctx = useContext(RouterContext);
  if (!ctx) throw new Error('RouterProvider yo‘q');
  return ctx;
}
