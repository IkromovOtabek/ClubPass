import { useQuery } from '@tanstack/react-query';
import { Card, ErrorBox, Loading, Page } from '../components/ui';
import { t } from '../i18n';
import { endpoints, type MyOrderDto } from '../lib/api';
import { formatDateTime, formatSum } from '../lib/format';
import { qk } from '../lib/queries';

const statusPill: Record<MyOrderDto['status'], string> = {
  NEW: 'pill pill-booked',
  ACCEPTED: 'pill pill-booked',
  DELIVERED: 'pill pill-started',
  CANCELLED: 'pill',
};

function payLabel(o: MyOrderDto): string {
  if (o.payMethod === 'WALLET') return t('orders.wallet');
  return o.paid ? t('orders.cashPaid') : t('orders.cashDue');
}

/** «Buyurtmalarim»: kompyuterdan o'zi bergan va administrator yozgan bar buyurtmalari */
export function OrdersPage() {
  const orders = useQuery({
    queryKey: qk.orders,
    queryFn: () => endpoints.myOrders(30),
    refetchInterval: 30_000,
  });

  return (
    <Page title={t('orders.title')}>
      {orders.isPending ? (
        <Loading />
      ) : orders.isError ? (
        <ErrorBox error={orders.error} onRetry={() => void orders.refetch()} />
      ) : orders.data.length === 0 ? (
        <p className="muted center-text">{t('orders.empty')}</p>
      ) : (
        <Card className="list">
          {orders.data.map((o) => (
            <div className="list-item" key={o.id}>
              <div>
                <div>{o.items.map((i) => `${i.name} ×${i.qty}`).join(', ')}</div>
                <div className="muted small">
                  {formatDateTime(o.createdAt)} · {o.clubName} · PC #{o.pcNumber}
                </div>
                <div className="muted small">
                  {payLabel(o)}
                  {o.byStaff && ' · ' + t('orders.byStaff')}
                </div>
                {o.note && <div className="muted small">«{o.note}»</div>}
              </div>
              <div className="order-side">
                <div className={o.status === 'CANCELLED' ? 'amount' : 'amount neg'}>
                  {formatSum(o.total)}
                </div>
                <span className={statusPill[o.status]}>{t(`orders.status.${o.status}`)}</span>
              </div>
            </div>
          ))}
        </Card>
      )}
    </Page>
  );
}
