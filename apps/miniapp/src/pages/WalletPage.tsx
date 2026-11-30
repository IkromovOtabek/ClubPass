import { formatSum } from '@clubpass/shared/format';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Card, ErrorBox, Loading, Page, Row } from '../components/ui';
import { MainAction } from '../components/MainAction';
import { t, tMaybe } from '../i18n';
import { endpoints } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { qk, useMe } from '../lib/queries';
import { tg } from '../lib/telegram';

export function WalletPage() {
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
        {hasPhone && <Row label={t('wallet.phone')} value={me.data.phone} />}
      </Card>

      {hasPhone ? (
        <Card className="hint">
          <p>{t('wallet.topUpSoon')}</p>
        </Card>
      ) : (
        <Card className="warning">
          <p>{t('wallet.phoneRequired')}</p>
        </Card>
      )}
      {info && <p className="muted center-text">{info}</p>}
      {sharePhone.isError && <ErrorBox error={sharePhone.error} />}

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
                <div>{tMaybe('wallet.types.' + e.type, e.type)}</div>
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
