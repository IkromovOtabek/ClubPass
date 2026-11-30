import { formatSum } from '@clubpass/shared/format';
import { useQuery } from '@tanstack/react-query';
import { Card, ErrorBox, Loading, Page } from '../components/ui';
import { t, tMaybe } from '../i18n';
import { endpoints } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { qk } from '../lib/queries';

export function HistoryPage() {
  const history = useQuery({ queryKey: qk.history, queryFn: () => endpoints.history(30) });

  return (
    <Page title={t('history.title')}>
      {history.isPending ? (
        <Loading />
      ) : history.isError ? (
        <ErrorBox error={history.error} onRetry={() => void history.refetch()} />
      ) : history.data.length === 0 ? (
        <p className="muted center-text">{t('history.empty')}</p>
      ) : (
        <Card className="list">
          {history.data.map((s) => (
            <div className="list-item" key={s.id}>
              <div>
                <div>
                  {s.club.name} · PC #{s.pc.number}
                </div>
                <div className="muted small">
                  {formatDateTime(s.startedAt)} · {t('history.minutes', { n: s.chargedMinutes })}
                </div>
                <div className="muted small">
                  {s.status === 'ACTIVE'
                    ? t('history.active')
                    : tMaybe('history.reasons.' + (s.endReason ?? ''), s.endReason ?? '')}
                </div>
              </div>
              <div className="amount neg">{formatSum(s.totalCharged)}</div>
            </div>
          ))}
        </Card>
      )}
    </Page>
  );
}
