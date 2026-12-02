import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, ErrorBox, Loading, Page, Row } from '../components/ui';
import { MainAction } from '../components/MainAction';
import { t } from '../i18n';
import { endpoints, type BookingDto } from '../lib/api';
import { formatSum, zonedDay, zonedTime, zonedToIso } from '../lib/format';
import { qk, useMe, useMyBookings } from '../lib/queries';
import { useRouter } from '../lib/router';
import { tg } from '../lib/telegram';

/** Shuncha daqiqa oldin bekor qilinsa depozit qaytadi (server qoidasi bilan bir xil) */
const FREE_CANCEL_MIN = 60;
const DURATIONS = [60, 120, 180, 240, 360];
const DAYS = 7;

/** Mening bronlarim: kutilayotgan va oxirgi 7 kundagilar */
export function BookingsPage() {
  const { navigate } = useRouter();
  const bookings = useMyBookings();

  return (
    <Page title={t('booking.title')}>
      {bookings.isPending ? (
        <Loading />
      ) : bookings.isError ? (
        <ErrorBox error={bookings.error} onRetry={() => void bookings.refetch()} />
      ) : bookings.data.length === 0 ? (
        <Card className="hint">
          <p>{t('booking.empty')}</p>
        </Card>
      ) : (
        bookings.data.map((b) => <BookingCard key={b.id} booking={b} />)
      )}
      <MainAction text={t('booking.new')} onClick={() => navigate({ name: 'book' })} />
    </Page>
  );
}

export function BookingCard({ booking: b }: { booking: BookingDto }) {
  const qc = useQueryClient();
  const cancel = useMutation({
    mutationFn: () => endpoints.cancelBooking(b.id),
    onSuccess: async () => {
      tg.haptic('success');
      await qc.invalidateQueries({ queryKey: qk.bookings });
      await qc.invalidateQueries({ queryKey: qk.me });
    },
    onError: () => tg.haptic('error'),
  });
  const tz = b.club.timezone;

  async function confirmCancel() {
    const refundable = Date.parse(b.startsAt) - Date.now() >= FREE_CANCEL_MIN * 60_000;
    const text =
      b.deposit === '0' || refundable
        ? t('booking.cancelConfirm')
        : t('booking.cancelConfirmLate', { sum: formatSum(b.deposit) });
    if (await tg.confirm(text)) cancel.mutate();
  }

  return (
    <Card className={'booking-card' + (b.status === 'BOOKED' ? '' : ' muted-card')}>
      <div className="booking-head">
        <strong>
          {b.club.name} · PC #{b.pc.number}
        </strong>
        <span className={'pill pill-' + b.status.toLowerCase()}>
          {t(`booking.status.${b.status}`)}
        </span>
      </div>
      <div className="booking-when">
        {zonedTime(b.startsAt, tz, true)}–{zonedTime(b.endsAt, tz)}
      </div>
      <div className="muted small">
        {b.pc.zone.name}
        {b.deposit !== '0' && ' · ' + t('booking.depositShort', { sum: formatSum(b.deposit) })}
      </div>
      {b.status === 'BOOKED' && (
        <>
          <p className="muted small booking-tip">{t('booking.tip')}</p>
          {cancel.isError && <ErrorBox error={cancel.error} />}
          <button className="btn" disabled={cancel.isPending} onClick={() => void confirmCancel()}>
            {t('booking.cancel')}
          </button>
        </>
      )}
    </Card>
  );
}

/** Yangi bron: klub → zona → kun → vaqt → davomiylik; bo'sh joy va depozit darhol tekshiriladi. */
export function BookPage() {
  const { navigate } = useRouter();
  const qc = useQueryClient();
  const me = useMe();
  const clubs = useQuery({ queryKey: ['booking', 'clubs'], queryFn: endpoints.bookingClubs });
  const [clubId, setClubId] = useState<string | null>(null);
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [day, setDay] = useState(0);
  const [minute, setMinute] = useState<number | null>(null);
  const [duration, setDuration] = useState(120);
  // Sahifa ochilgan payt: bugungi o'tgan vaqtlar ro'yxatga kirmaydi
  const [openedAt] = useState(() => Date.now());

  const club = clubs.data?.find((c) => c.id === clubId) ?? clubs.data?.[0];
  const zone = club?.zones.find((z) => z.id === zoneId) ?? club?.zones[0];
  const tz = club?.timezone ?? 'Asia/Tashkent';
  const ymd = zonedDay(tz, day);

  // 30 daqiqalik vaqtlar; bugun — hozirdan keyingilari
  const slots = useMemo(() => {
    const all = Array.from({ length: 48 }, (_, i) => i * 30);
    if (day !== 0) return all;
    const from = openedAt + 5 * 60_000;
    return all.filter((m) => Date.parse(zonedToIso(ymd, m, tz)) > from);
  }, [day, ymd, tz, openedAt]);
  // Tanlanmagan bo'lsa: bugun — eng yaqin vaqt, boshqa kunlar — kechki 18:00
  const fallback = day !== 0 && slots.includes(18 * 60) ? 18 * 60 : (slots[0] ?? null);
  const slot = minute !== null && slots.includes(minute) ? minute : fallback;
  const startsAt = slot !== null ? zonedToIso(ymd, slot, tz) : null;

  const params =
    club && zone && startsAt
      ? { clubId: club.id, zoneId: zone.id, startsAt, durationMin: duration }
      : null;
  const avail = useQuery({
    queryKey: ['booking', 'availability', params],
    queryFn: () => endpoints.bookingAvailability(params!),
    enabled: params !== null,
  });
  const create = useMutation({
    mutationFn: () => endpoints.createBooking(params!),
    onSuccess: async () => {
      tg.haptic('success');
      await qc.invalidateQueries({ queryKey: qk.bookings });
      await qc.invalidateQueries({ queryKey: qk.me });
      navigate({ name: 'bookings' }, { replace: true });
      void tg.alert(t('booking.created'));
    },
    onError: () => tg.haptic('error'),
  });

  if (clubs.isPending || me.isPending) return <Loading />;
  if (clubs.isError) return <ErrorBox error={clubs.error} onRetry={() => void clubs.refetch()} />;
  if (!club || !zone) {
    return (
      <Page title={t('booking.new')}>
        <Card className="hint">
          <p>{t('booking.noClubs')}</p>
        </Card>
      </Page>
    );
  }

  const deposit = avail.data ? BigInt(avail.data.deposit) : null;
  const balance = me.data ? BigInt(me.data.balance) : 0n;
  const enough = deposit === null || balance >= deposit;
  const canBook = !!avail.data?.available && enough && !create.isPending;
  const hm = (m: number) =>
    String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

  return (
    <Page title={t('booking.new')}>
      {clubs.data.length > 1 && (
        <>
          <h2>{t('booking.club')}</h2>
          <div className="chips">
            {clubs.data.map((c) => (
              <button
                key={c.id}
                className={'chip' + (c.id === club.id ? ' active' : '')}
                onClick={() => {
                  setClubId(c.id);
                  setZoneId(null);
                }}
              >
                {c.name}
              </button>
            ))}
          </div>
        </>
      )}
      <Card>
        <strong>{club.name}</strong>
        {club.address && <div className="muted small">{club.address}</div>}
      </Card>

      <h2>{t('booking.zone')}</h2>
      <div className="chips">
        {club.zones.map((z) => (
          <button
            key={z.id}
            className={'chip' + (z.id === zone.id ? ' active' : '')}
            onClick={() => setZoneId(z.id)}
          >
            {z.name}
            {z.pricePerHour && (
              <span className="chip-sub">
                {' '}
                · {formatSum(z.pricePerHour)}/{t('start.hourShort')}
              </span>
            )}
          </button>
        ))}
      </div>

      <h2>{t('booking.day')}</h2>
      <div className="chips">
        {Array.from({ length: DAYS }, (_, i) => (
          <button
            key={i}
            className={'chip' + (i === day ? ' active' : '')}
            onClick={() => setDay(i)}
          >
            {i === 0
              ? t('booking.today')
              : i === 1
                ? t('booking.tomorrow')
                : zonedDay(tz, i).slice(8, 10) + '.' + zonedDay(tz, i).slice(5, 7)}
          </button>
        ))}
      </div>

      <h2>{t('booking.time')}</h2>
      {slots.length === 0 ? (
        <p className="muted small">{t('booking.noSlots')}</p>
      ) : (
        <select
          className="input"
          value={slot ?? ''}
          onChange={(e) => setMinute(Number(e.target.value))}
        >
          {slots.map((m) => (
            <option key={m} value={m}>
              {hm(m)}
            </option>
          ))}
        </select>
      )}

      <h2>{t('booking.duration')}</h2>
      <div className="chips">
        {DURATIONS.map((d) => (
          <button
            key={d}
            className={'chip' + (d === duration ? ' active' : '')}
            onClick={() => setDuration(d)}
          >
            {t('booking.hours', { h: d / 60 })}
          </button>
        ))}
      </div>

      <Card>
        <Row
          label={t('booking.freePcs')}
          value={
            avail.isFetching && !avail.data
              ? '…'
              : avail.data
                ? avail.data.available
                  ? String(avail.data.freePcs)
                  : t('booking.full')
                : '—'
          }
        />
        {deposit !== null && (
          <Row
            label={t('booking.deposit')}
            value={deposit === 0n ? t('booking.noDeposit') : <strong>{formatSum(deposit)}</strong>}
          />
        )}
        <Row label={t('start.balance')} value={formatSum(balance)} />
        {deposit !== null && deposit > 0n && (
          <p className="muted small booking-tip">{t('booking.depositRules')}</p>
        )}
      </Card>
      {avail.isError && <ErrorBox error={avail.error} />}
      {!enough && (
        <Card className="warning">
          <p>{t('booking.lowBalance', { sum: formatSum(deposit ?? 0n) })}</p>
          <button className="btn" onClick={() => navigate({ name: 'wallet' })}>
            {t('start.topUp')}
          </button>
        </Card>
      )}
      {create.isError && <ErrorBox error={create.error} />}
      <MainAction
        text={
          deposit && deposit > 0n
            ? t('booking.submitDeposit', { sum: formatSum(deposit) })
            : t('booking.submit')
        }
        disabled={!canBook}
        loading={create.isPending}
        onClick={() => canBook && create.mutate()}
      />
    </Page>
  );
}
