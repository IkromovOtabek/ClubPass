import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, ErrorBox, Loading, Page, Row } from '../components/ui';
import { MainAction } from '../components/MainAction';
import { LangSwitch } from '../components/LangSwitch';
import { QrIcon } from '../components/QrIcon';
import { t } from '../i18n';
import { endpoints, type SessionDto } from '../lib/api';
import { formatDuration, formatSum, minutesLeft } from '../lib/format';
import { qk, useActiveSession, useMe, useMyBookings, useNow } from '../lib/queries';
import { BookingCard } from './BookingsPage';
import { useRouter } from '../lib/router';
import { tokenFromQrText } from '../lib/start-param';
import { tg } from '../lib/telegram';

export function HomePage() {
  const me = useMe();
  const active = useActiveSession();
  const bookings = useMyBookings();
  const { navigate } = useRouter();
  // Eng yaqin kutilayotgan bron bosh sahifada ko'rinadi
  const upcoming = (bookings.data ?? [])
    .filter((b) => b.status === 'BOOKED')
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];

  if (me.isPending || active.isPending) return <Loading />;
  if (me.isError) return <ErrorBox error={me.error} onRetry={() => void me.refetch()} />;

  const session = active.data?.session ?? null;

  async function scan() {
    if (!tg.canScanQr()) {
      await tg.alert(t('home.scanFallback'));
      return;
    }
    const token = await tg.scanQr(t('home.scanHint'), tokenFromQrText);
    if (token) navigate({ name: 'start', token });
  }

  return (
    <Page>
      <div className="hello-row">
        <p className="hello">{t('home.hello', { name: me.data.firstName ?? '' })}</p>
        <LangSwitch />
      </div>
      <Card className="balance-card">
        <span className="muted">{t('home.balance')}</span>
        <strong className="balance">{formatSum(me.data.balance)}</strong>
        {BigInt(me.data.bonusBalance) > 0n && (
          <span className="bonus-line">
            🎁 {t('wallet.bonus')}: <strong>{formatSum(me.data.bonusBalance)}</strong>
          </span>
        )}
        {BigInt(me.data.held) > 0n && (
          <span className="bonus-line">
            {t('wallet.held')}: <strong>{formatSum(me.data.held)}</strong>
          </span>
        )}
      </Card>

      {session ? (
        <ActiveSession
          session={session}
          balance={BigInt(me.data.balance) + BigInt(me.data.bonusBalance) + BigInt(me.data.held)}
        />
      ) : (
        <>
          <Card className="hint">
            <div className="qr-icon">
              <QrIcon />
            </div>
            <p>{t('home.noSession')}</p>
          </Card>
          <MainAction text={t('home.scan')} onClick={() => void scan()} />
        </>
      )}

      {upcoming && <BookingCard booking={upcoming} />}
      <NewsFeed />

      <nav className="menu">
        <button className="menu-item" onClick={() => navigate({ name: 'chats' })}>
          {t('nav.chat')} <span>›</span>
        </button>
        <button className="menu-item" onClick={() => navigate({ name: 'bookings' })}>
          {t('nav.bookings')} <span>›</span>
        </button>
        <button className="menu-item" onClick={() => navigate({ name: 'wallet' })}>
          {t('nav.wallet')} <span>›</span>
        </button>
        <button className="menu-item" onClick={() => navigate({ name: 'orders' })}>
          {t('nav.orders')} <span>›</span>
        </button>
        <button className="menu-item" onClick={() => navigate({ name: 'history' })}>
          {t('nav.history')} <span>›</span>
        </button>
      </nav>
    </Page>
  );
}

function ActiveSession({ session, balance }: { session: SessionDto; balance: bigint }) {
  const now = useNow();
  const qc = useQueryClient();
  const end = useMutation({
    mutationFn: () => endpoints.end(session.id),
    onSuccess: async () => {
      tg.haptic('success');
      await qc.invalidateQueries({ queryKey: qk.me });
    },
    onError: () => tg.haptic('error'),
  });

  const playingUntil = session.pausedAt ? new Date(session.pausedAt) : now;
  const elapsedSec =
    (playingUntil.getTime() - Date.parse(session.startedAt) - (session.pausedMs ?? 0)) / 1000;
  const left = minutesLeft(
    balance,
    BigInt(session.pricePerMinute),
    new Date(session.paidUntil),
    playingUntil,
  );

  async function confirmEnd() {
    if (await tg.confirm(t('home.endConfirm'))) end.mutate();
  }

  return (
    <>
      <Card className="session-card">
        <div className="session-head">
          <span className="pulse" aria-hidden />
          <span>{t('home.activeTitle')}</span>
        </div>
        <div className="session-place">
          {session.club.name} · PC #{session.pc.number}
        </div>
        <div className="timer">{formatDuration(elapsedSec)}</div>
        <Row label={t('home.remaining')} value={t('home.remainingValue', { min: left })} />
        <Row label={t('home.spent')} value={formatSum(session.totalCharged)} />
        {session.packageName && <Row label={t('home.package')} value={session.packageName} />}
        <Row
          label={t('home.price')}
          value={t('home.perMinute', { price: formatSum(session.pricePerMinute) })}
        />
      </Card>
      {end.isError && <ErrorBox error={end.error} />}
      <MainAction text={t('home.end')} onClick={() => void confirmEnd()} loading={end.isPending} />
    </>
  );
}

/** O'ynagan klublar yangiliklari (3 tagacha, bosilsa to'liq matn) */
function NewsFeed() {
  const news = useQuery({ queryKey: ['me', 'news'], queryFn: endpoints.news, staleTime: 60_000 });
  const [open, setOpen] = useState<string | null>(null);
  if (!news.data || news.data.length === 0) return null;
  return (
    <>
      <h2>{t('news.title')}</h2>
      {news.data.slice(0, 3).map((n) => (
        <Card key={n.id} className="news-card">
          <button className="news-btn" onClick={() => setOpen(open === n.id ? null : n.id)}>
            {n.imageUrl && <img src={n.imageUrl} alt="" className="news-img" />}
            <span className="muted small">
              {n.pinned && '📌 '}
              {n.clubName}
            </span>
            <strong>{n.title}</strong>
            <span className={'news-body' + (open === n.id ? ' open' : '')}>{n.body}</span>
          </button>
        </Card>
      ))}
    </>
  );
}
