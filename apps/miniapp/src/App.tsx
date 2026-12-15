import { Fragment } from 'react';
import { t, useLocale } from './i18n';
import { isDevBrowser } from './lib/api';
import { RouterProvider, useRouter, type Route } from './lib/router';
import { getWebApp } from './lib/telegram';
import { ChatPage, ChatsPage } from './pages/ChatPage';
import { BookPage, BookingsPage } from './pages/BookingsPage';
import { HistoryPage } from './pages/HistoryPage';
import { OrdersPage } from './pages/OrdersPage';
import { HomePage } from './pages/HomePage';
import { StartPage } from './pages/StartPage';
import { WalletPage } from './pages/WalletPage';

export function App({ initial }: { initial: Route[] }) {
  if (!getWebApp() && !isDevBrowser()) {
    return <div className="center muted">{t('common.notInTelegram')}</div>;
  }
  return (
    <RouterProvider initial={initial}>
      {isDevBrowser() && <div className="dev-banner">{t('common.devMode')}</div>}
      <Screen />
    </RouterProvider>
  );
}

function Screen() {
  const locale = useLocale();
  // Til almashganda sahifa qayta chiziladi (marshrut saqlanadi)
  return (
    <Fragment key={locale}>
      <ScreenRoute />
    </Fragment>
  );
}

function ScreenRoute() {
  const { route } = useRouter();
  switch (route.name) {
    case 'home':
      return <HomePage />;
    case 'start':
      return <StartPage key={route.token} token={route.token} />;
    case 'wallet':
      return <WalletPage allowClubId={route.allowClubId} />;
    case 'history':
      return <HistoryPage />;
    case 'orders':
      return <OrdersPage />;
    case 'bookings':
      return <BookingsPage />;
    case 'book':
      return <BookPage />;
    case 'chats':
      return <ChatsPage />;
    case 'chat':
      return <ChatPage key={route.clubId} clubId={route.clubId} clubName={route.clubName} />;
  }
}
