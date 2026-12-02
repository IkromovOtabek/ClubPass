import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, ErrorBox, Loading, Page, Row } from '../components/ui';
import { MainAction } from '../components/MainAction';
import { t } from '../i18n';
import { ApiError, endpoints, type QrPreview } from '../lib/api';
import { formatMinutes, formatSum, zonedTime } from '../lib/format';
import { qk } from '../lib/queries';
import { useRouter } from '../lib/router';
import { tokenFromQrText } from '../lib/start-param';
import { tg } from '../lib/telegram';

/** QR'dan ochilgan sahifa: PC, tarif va balans → "Boshlash". */
export function StartPage({ token }: { token: string }) {
  const { navigate } = useRouter();
  const qc = useQueryClient();
  const preview = useQuery({
    queryKey: ['qr', token],
    queryFn: () => endpoints.qrPreview(token),
    staleTime: 0,
  });
  /** null — daqiqalik tarif */
  const [packageId, setPackageId] = useState<string | null>(null);
  const start = useMutation({
    mutationFn: () => endpoints.start(token, packageId ?? undefined),
    onSuccess: async () => {
      tg.haptic('success');
      await qc.invalidateQueries({ queryKey: qk.me });
      navigate({ name: 'home' }, { replace: true });
      void tg.alert(t('start.started'));
    },
    onError: () => tg.haptic('error'),
  });

  async function rescan() {
    const next = await tg.scanQr(t('home.scanHint'), tokenFromQrText);
    if (next) navigate({ name: 'start', token: next }, { replace: true });
  }

  if (preview.isPending) return <Loading />;
  const expired =
    (preview.error instanceof ApiError && preview.error.status === 410) ||
    (start.error instanceof ApiError && start.error.status === 410);
  if (expired) {
    return (
      <Page title={t('start.title')}>
        <Card className="error">
          <p>{t('start.expired')}</p>
        </Card>
        {tg.canScanQr() && <MainAction text={t('home.scan')} onClick={() => void rescan()} />}
      </Page>
    );
  }
  if (preview.isError) {
    return (
      <Page title={t('start.title')}>
        <ErrorBox error={preview.error} onRetry={() => void preview.refetch()} />
      </Page>
    );
  }

  const p = preview.data;
  const pkg = p.packages.find((x) => x.id === packageId) ?? null;
  // Paket tanlansa — daqiqalik minimal balans emas, paket narxi tekshiriladi
  const baseOk =
    p.pc.online &&
    p.pc.status === 'IDLE' &&
    p.tariff !== null &&
    !p.hasActiveSession &&
    !p.reservedUntil;
  const canStart = pkg ? baseOk && pkg.affordable : p.canStart;
  const blocker = pkg
    ? baseOk
      ? pkg.affordable
        ? null
        : t('start.reasons.lowBalance', { sum: formatSum(pkg.price) })
      : blockReason(p)
    : blockReason(p);
  return (
    <Page title={t('start.title')}>
      <Card className="pc-card">
        <div className="pc-number">{t('start.pc', { n: p.pc.number })}</div>
        <div className="muted">{p.club.name}</div>
        {p.club.address && <div className="muted small">{p.club.address}</div>}
      </Card>
      <Card>
        <Row label={t('start.zone')} value={p.zone.name} />
        {p.tariff && (
          <>
            <Row label={t('start.tariff')} value={p.tariff.name} />
            <Row label={t('start.pricePerHour')} value={formatSum(p.tariff.pricePerHour)} />
            <Row label={t('start.pricePerMinute')} value={formatSum(p.tariff.pricePerMinute)} />
          </>
        )}
        <Row label={t('start.balance')} value={<strong>{formatSum(p.balance)}</strong>} />
        {!pkg && <Row label={t('start.minRequired')} value={formatSum(p.minRequired)} />}
      </Card>

      {p.myBooking && (
        <Card className="info">
          <p>
            {p.myBooking.deposit === '0'
              ? t('start.myBooking')
              : t('start.myBookingDeposit', { sum: formatSum(p.myBooking.deposit) })}
          </p>
        </Card>
      )}
      {p.nextBookingAt && !p.reservedUntil && (
        <Card className="warning">
          <p>{t('start.nextBooking', { time: zonedTime(p.nextBookingAt, p.club.timezone) })}</p>
        </Card>
      )}

      {p.packages.length > 0 && (
        <>
          <h2>{t('start.packages')}</h2>
          <div className="package-list">
            <button
              type="button"
              className={'package-option' + (pkg === null ? ' active' : '')}
              onClick={() => setPackageId(null)}
            >
              <span>
                <strong>{t('start.perMinute')}</strong>
                <span className="muted small">{t('start.perMinuteHint')}</span>
              </span>
              {p.tariff && (
                <span className="package-price">
                  {formatSum(p.tariff.pricePerHour)}/{t('start.hourShort')}
                </span>
              )}
            </button>
            {p.packages.map((x) => (
              <button
                key={x.id}
                type="button"
                className={'package-option' + (packageId === x.id ? ' active' : '')}
                onClick={() => setPackageId(x.id)}
              >
                <span>
                  <strong>{x.name}</strong>
                  <span className="muted small">{formatMinutes(x.minutes)}</span>
                </span>
                <span className="package-price">{formatSum(x.price)}</span>
              </button>
            ))}
          </div>
          {pkg && <p className="muted small package-note">{t('start.packageNote')}</p>}
        </>
      )}

      {blocker && (
        <Card className="warning">
          <p>{blocker}</p>
          {p.hasActiveSession ? (
            <button className="btn" onClick={() => navigate({ name: 'home' }, { replace: true })}>
              {t('start.toActive')}
            </button>
          ) : (
            BigInt(p.balance) < BigInt(pkg ? pkg.price : p.minRequired) && (
              <button className="btn" onClick={() => navigate({ name: 'wallet' })}>
                {t('start.topUp')}
              </button>
            )
          )}
        </Card>
      )}
      {start.isError && <ErrorBox error={start.error} />}

      {canStart && (
        <MainAction
          text={
            pkg ? t('start.startPackage', { sum: formatSum(pkg.price) }) : t('start.startButton')
          }
          onClick={() => start.mutate()}
          loading={start.isPending}
        />
      )}
    </Page>
  );
}

function blockReason(p: QrPreview): string | null {
  if (p.canStart) return null;
  if (p.hasActiveSession) return t('start.reasons.hasActive');
  if (p.reservedUntil) return t('start.reasons.reserved');
  if (!p.pc.online) return t('start.reasons.offline');
  if (p.pc.status !== 'IDLE') return t('start.reasons.busy');
  if (!p.tariff) return t('start.reasons.noTariff');
  return t('start.reasons.lowBalance', { sum: formatSum(p.minRequired) });
}
