import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Card, ErrorBox, Loading, Page, Row } from '../components/ui';
import { MainAction } from '../components/MainAction';
import { TopUp } from '../components/TopUp';
import { t, tMaybe } from '../i18n';
import { endpoints } from '../lib/api';
import { formatDateTime, formatSum } from '../lib/format';
import { qk, useMe } from '../lib/queries';
import { tg } from '../lib/telegram';

export function WalletPage({ allowClubId }: { allowClubId?: string }) {
  const me = useMe();
  const qc = useQueryClient();
  const [info, setInfo] = useState<string | null>(null);
  const ledger = useInfiniteQuery({
    queryKey: qk.ledger,
    queryFn: ({ pageParam }) => endpoints.ledger(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  // Telefon: Telegram "raqamni ulashish" → imzolangan javob serverda tekshiriladi.
  // Raqam bot chatiga ham boradi va bot uni saqlaydi (zaxira yo'l).
  const sharePhone = useMutation({
    mutationFn: async () => {
      const res = await tg.requestContact();
      if (!res || res.status !== 'sent') return null;
      if (res.response) return endpoints.submitPhone(res.response);
      return { phone: null };
    },
    onSuccess: async (res) => {
      if (!res) {
        setInfo(t('wallet.phoneCancelled'));
        return;
      }
      tg.haptic('success');
      setInfo(t('wallet.phoneSaved'));
      // bot yo'li bilan saqlangan bo'lsa ham bir necha soniyada /me yangilanadi
      await qc.invalidateQueries({ queryKey: qk.me });
    },
    onError: () => tg.haptic('error'),
  });

  if (me.isPending) return <Loading />;
  if (me.isError) return <ErrorBox error={me.error} onRetry={() => void me.refetch()} />;

  const hasPhone = Boolean(me.data.phone);
  const entries = ledger.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <Page title={t('wallet.title')}>
      <Card className="balance-card">
        <span className="muted">{t('home.balance')}</span>
        <strong className="balance">{formatSum(me.data.balance)}</strong>
        <Row label={t('wallet.bonus')} value={formatSum(me.data.bonusBalance)} />
        {BigInt(me.data.held) > 0n && (
          <Row label={t('wallet.held')} value={formatSum(me.data.held)} />
        )}
        {hasPhone && <Row label={t('wallet.phone')} value={me.data.phone} />}
      </Card>
      <p className="muted small bonus-hint">{t('wallet.bonusHint')}</p>

      {hasPhone ? (
        <TopUp />
      ) : (
        <Card className="warning">
          <p>{t('wallet.phoneRequired')}</p>
        </Card>
      )}
      {info && <p className="muted center-text">{info}</p>}
      {sharePhone.isError && <ErrorBox error={sharePhone.error} />}

      <WalletClubPermissions focusClubId={allowClubId} />
      <PromoCard />
      {!me.data.birthDate && <BirthDateCard />}

      <h2>{t('wallet.history')}</h2>
      {ledger.isPending ? (
        <Loading />
      ) : ledger.isError ? (
        <ErrorBox error={ledger.error} onRetry={() => void ledger.refetch()} />
      ) : entries.length === 0 ? (
        <p className="muted center-text">{t('wallet.empty')}</p>
      ) : (
        <Card className="list">
          {entries.map((e) => (
            <div className="list-item" key={e.id}>
              <div>
                <div>
                  {tMaybe(
                    'wallet.types.' +
                      (e.type === 'HOLD' && BigInt(e.amount) > 0n ? 'HOLD_RELEASE' : e.type),
                    e.type,
                  )}
                  {e.account === 'BONUS' && <span className="tag-bonus">{t('wallet.bonus')}</span>}
                </div>
                <div className="muted small">{formatDateTime(e.createdAt)}</div>
              </div>
              <div className={'amount ' + (BigInt(e.amount) < 0n ? 'neg' : 'pos')}>
                {BigInt(e.amount) > 0n ? '+' : ''}
                {formatSum(e.amount)}
              </div>
            </div>
          ))}
          {ledger.hasNextPage && (
            <button
              className="btn btn-ghost"
              onClick={() => void ledger.fetchNextPage()}
              disabled={ledger.isFetchingNextPage}
            >
              {t('common.more')}
            </button>
          )}
        </Card>
      )}

      {!hasPhone && (
        <MainAction
          text={t('wallet.sharePhone')}
          onClick={() => sharePhone.mutate()}
          loading={sharePhone.isPending}
        />
      )}
    </Page>
  );
}

/** `focusClubId` — kassadagi rozilik QR'idan kelganda shu klub tanlangan va ochiq bo'ladi. */
function WalletClubPermissions({ focusClubId }: { focusClubId?: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(Boolean(focusClubId));
  const [clubId, setClubId] = useState(focusClubId ?? '');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusClubId) ref.current?.scrollIntoView({ block: 'center' });
  }, [focusClubId]);
  const queryKey = ['me', 'wallet', 'clubs'];
  const clubs = useQuery({ queryKey, queryFn: endpoints.walletClubs, enabled: open });
  const selected = clubs.data?.find((club) => club.id === clubId);
  const change = useMutation({
    mutationFn: ({ id, allowed }: { id: string; allowed: boolean }) =>
      endpoints.setWalletClub(id, allowed),
    onSuccess: () => {
      tg.haptic('success');
      return qc.invalidateQueries({ queryKey });
    },
  });

  return (
    <Card>
      <div ref={ref} />
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>{t('wallet.clubAccess')}</summary>
        <p className="muted small">{t('wallet.clubAccessHint')}</p>
        {clubs.isPending && open && <Loading />}
        {clubs.isError && <ErrorBox error={clubs.error} onRetry={() => void clubs.refetch()} />}
        {clubs.data?.length === 0 && <p className="muted small">{t('wallet.clubAccessEmpty')}</p>}
        {clubs.data && clubs.data.length > 0 && (
          <div className="inline-form">
            <select
              className="input"
              aria-label={t('booking.club')}
              value={clubId}
              onChange={(e) => {
                change.reset();
                setClubId(e.target.value);
              }}
            >
              <option value="">{t('wallet.clubAccessSelect')}</option>
              {clubs.data.map((club) => (
                <option key={club.id} value={club.id}>
                  {club.name}
                  {club.address ? ' · ' + club.address : ''}
                  {club.allowed ? ' ✓' : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn"
              disabled={!selected || change.isPending || (!selected.available && !selected.allowed)}
              onClick={() =>
                selected && change.mutate({ id: selected.id, allowed: !selected.allowed })
              }
            >
              {t(selected?.allowed ? 'wallet.clubAccessRevoke' : 'wallet.clubAccessAllow')}
            </button>
          </div>
        )}
        {change.isError && <ErrorBox error={change.error} />}
      </details>
    </Card>
  );
}

/** Promo-kod: bonus darhol bonus balansga tushadi */
function PromoCard() {
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const redeem = useMutation({
    mutationFn: () => endpoints.redeemPromo(code.trim()),
    onSuccess: async (r) => {
      tg.haptic('success');
      setCode('');
      await qc.invalidateQueries({ queryKey: qk.me });
      await qc.invalidateQueries({ queryKey: qk.ledger });
      void tg.alert(t('wallet.promoDone', { sum: formatSum(r.amount), club: r.clubName }));
    },
    onError: () => tg.haptic('error'),
  });
  return (
    <Card>
      <strong>{t('wallet.promoTitle')}</strong>
      <div className="inline-form">
        <input
          className="input"
          value={code}
          placeholder={t('wallet.promoPlaceholder')}
          autoCapitalize="characters"
          maxLength={32}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
        />
        <button
          className="btn"
          disabled={code.trim().length < 3 || redeem.isPending}
          onClick={() => redeem.mutate()}
        >
          {t('wallet.promoApply')}
        </button>
      </div>
      {redeem.isError && <p className="error-text small">{(redeem.error as Error).message}</p>}
    </Card>
  );
}

/** Tug'ilgan kun — bir marta kiritiladi, o'sha kuni klublardan sovg'a bonusi */
function BirthDateCard() {
  const qc = useQueryClient();
  const [date, setDate] = useState('');
  const save = useMutation({
    mutationFn: () => endpoints.setBirthDate(date),
    onSuccess: async () => {
      tg.haptic('success');
      await qc.invalidateQueries({ queryKey: qk.me });
    },
    onError: () => tg.haptic('error'),
  });
  return (
    <Card>
      <strong>{t('wallet.birthTitle')}</strong>
      <p className="muted small">{t('wallet.birthHint')}</p>
      <div className="inline-form">
        <input
          className="input"
          type="date"
          value={date}
          max={new Date().toISOString().slice(0, 10)}
          onChange={(e) => setDate(e.target.value)}
        />
        <button className="btn" disabled={!date || save.isPending} onClick={() => save.mutate()}>
          {t('wallet.birthSave')}
        </button>
      </div>
      {save.isError && <p className="error-text small">{(save.error as Error).message}</p>}
    </Card>
  );
}
