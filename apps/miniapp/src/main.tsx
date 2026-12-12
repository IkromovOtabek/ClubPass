import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ApiError } from './lib/api';
import { parseClubStartParam, parsePcStartParam } from './lib/start-param';
import { getWebApp } from './lib/telegram';
import type { Route } from './lib/router';
import '@fontsource-variable/manrope';
import './styles.css';

const wa = getWebApp();
wa?.ready();
wa?.expand();
wa?.setHeaderColor('secondary_bg_color');
wa?.setBackgroundColor('secondary_bg_color');

// QR'dan ochilgan: t.me/<bot>/<app>?startapp=pc_<token>. Dev brauzerda — ?startapp=pc_<token>
const startParam =
  wa?.initDataUnsafe.start_param ?? new URLSearchParams(location.search).get('startapp');
const token = parsePcStartParam(startParam);
// Kassadagi rozilik QR'i: ?startapp=club_<clubId>
const allowClubId = parseClubStartParam(startParam);
// To'lovdan qaytish: ?startapp=wallet
const initial: Route[] = token
  ? [{ name: 'home' }, { name: 'start', token }]
  : allowClubId
    ? [{ name: 'home' }, { name: 'wallet', allowClubId }]
    : startParam === 'wallet'
      ? [{ name: 'home' }, { name: 'wallet' }]
      : [{ name: 'home' }];

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App initial={initial} />
    </QueryClientProvider>
  </StrictMode>,
);
