import { formatSum } from '@clubpass/shared/format';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { t } from '../i18n';
import { endpoints, type OnlineProvider } from '../lib/api';
import { sumInputToTiyin } from '../lib/format';
import { qk } from '../lib/queries';
import { tg } from '../lib/telegram';
import { Card, ErrorBox, Loading } from './ui';
import { MainAction } from './MainAction';

/** Tayyor summalar, tiyin */
const PRESETS = ['1000000', '2000000', '5000000', '10000000'];
const PROVIDER_NAME: Record<OnlineProvider, string> = { CLICK: 'Click', PAYME: 'Payme' };
/** To'lov holatini shuncha vaqt kuzatamiz (keyin foydalanuvchi qayta ochganda ko'radi) */
const WATCH_MS = 15 * 60_000;

/**
 * Onlayn to'ldirish: usul va summa tanlanadi → server PENDING to'lov va provayder havolasini
 * qaytaradi → Click/Payme sahifasi ochiladi. Natija callback orqali serverga keladi; bu yerda
 * faqat to'lov holati kuzatiladi (pul hamyonga faqat server tasdiqlagach tushadi).
 */
export function TopUp() {
  const qc = useQueryClient();
  const options = useQuery({ queryKey: qk.paymentOptions, queryFn: endpoints.paymentOptions });
  const [provider, setProvider] = useState<OnlineProvider | null>(null);
  const [preset, setPreset] = useState<string | null>(PRESETS[1]!);
  const [custom, setCustom] = useState('');
  const [watch, setWatch] = useState<{ id: string; until: number } | null>(null);

  // To'lov holatini kuzatish; yakunlangach balans va tarix yangilanadi
  const status = useQuery({
    // 'me' prefiksidan tashqarida: profilni yangilash bu so'rovni qayta ishga tushirmasin
    queryKey: ['payment', watch?.id],
    queryFn: async () => {
      const p = await endpoints.payment(watch!.id);
      if (p.status !== 'PENDING') {
        tg.haptic(p.status === 'COMPLETED' ? 'success' : 'warning');
        void qc.invalidateQueries({ queryKey: qk.me, exact: true });
        void qc.invalidateQueries({ queryKey: qk.ledger });
      }
      return p;
    },
    enabled: !!watch,
    refetchInterval: (q) =>
      q.state.data?.status !== 'PENDING' && q.state.data
        ? false
        : Date.now() < (watch?.until ?? 0)
          ? 3000
          : false,
  });
  const done = status.data && status.data.status !== 'PENDING' ? status.data : null;
  const result = done
    ? done.status === 'COMPLETED'
      ? t('wallet.paid', { sum: formatSum(done.amount) })
      : t('wallet.cancelled')
    : null;
  const pending = !!watch && !done;

  const pay = useMutation({
    mutationFn: ({ p, amount }: { p: OnlineProvider; amount: string }) =>
      endpoints.createPayment(p, amount),
    onSuccess: (res) => {
      setWatch({ id: res.payment.id, until: Date.now() + WATCH_MS });
      tg.openLink(res.checkoutUrl);
    },
    onError: () => tg.haptic('error'),
  });

  if (options.isPending) return <Loading />;
  if (options.isError)
    return <ErrorBox error={options.error} onRetry={() => void options.refetch()} />;

  const { providers, min, max } = options.data;
  if (providers.length === 0) {
    return (
      <Card className="hint">
        <p>{t('wallet.topUpOffline')}</p>
      </Card>
    );
  }

  const chosen = provider ?? providers[0]!;
  const amount = custom ? sumInputToTiyin(custom) : preset;
  const valid = amount !== null && BigInt(amount) >= BigInt(min) && BigInt(amount) <= BigInt(max);

  return (
    <>
      <Card className="topup">
        <h2>{t('wallet.topUpTitle')}</h2>
        <div className="muted small">{t('wallet.method')}</div>
        <div className="chips">
          {providers.map((p) => (
            <button
              key={p}
              type="button"
              className={'chip' + (p === chosen ? ' active' : '')}
              onClick={() => setProvider(p)}
            >
              {PROVIDER_NAME[p]}
            </button>
          ))}
        </div>
        <div className="muted small">{t('wallet.amount')}</div>
        <div className="chips">
          {PRESETS.filter((v) => BigInt(v) >= BigInt(min) && BigInt(v) <= BigInt(max)).map((v) => (
            <button
              key={v}
              type="button"
              className={'chip' + (!custom && preset === v ? ' active' : '')}
              onClick={() => {
                setPreset(v);
                setCustom('');
              }}
            >
              {formatSum(v, '')}
            </button>
          ))}
        </div>
        <input
          className="input"
          inputMode="decimal"
          placeholder={t('wallet.amountCustom')}
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
        />
        <div className={'small ' + (custom && !valid ? 'error-text' : 'muted')}>
          {custom && !valid
            ? t('wallet.amountInvalid', { min: formatSum(min), max: formatSum(max) })
            : t('wallet.limits', { min: formatSum(min), max: formatSum(max) })}
        </div>
        <p className="muted small">{t('wallet.orCash')}</p>
      </Card>

      {pending && (
        <Card className="hint">
          <p>{t('wallet.pending')}</p>
        </Card>
      )}
      {result && <p className="center-text">{result}</p>}
      {pay.isError && <ErrorBox error={pay.error} />}

      <MainAction
        text={valid ? t('wallet.pay', { sum: formatSum(amount!) }) : t('wallet.topUp')}
        disabled={!valid}
        loading={pay.isPending}
        onClick={() => valid && pay.mutate({ p: chosen, amount: amount! })}
      />
    </>
  );
}
