'use client';

import { useState } from 'react';
import { CalendarClock, ChevronLeft, ChevronRight, Plus, Smartphone, X } from 'lucide-react';
import { useClub } from '@/lib/club';
import { formatSum } from '@/lib/money';
import { useBookings, useClubMutation, usePcs, useZones } from '@/lib/queries';
import { clubDay, clubHm, zonedToIso } from '@/lib/time';
import type { Booking, BookingStatus } from '@/lib/types';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import {
  Badge,
  Button,
  Card,
  Dialog,
  Empty,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
} from '@/components/ui';

const statusTone: Record<BookingStatus, 'blue' | 'green' | 'neutral' | 'red'> = {
  BOOKED: 'blue',
  STARTED: 'green',
  CANCELLED: 'neutral',
  NO_SHOW: 'red',
};

/** YYYY-MM-DD ga kun qo'shish */
function shiftDay(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export default function BookingsPage() {
  const { club } = useClub();
  const [date, setDate] = useState(() => clubDay(club.timezone));
  const [adding, setAdding] = useState(false);
  const [cancel, setCancelState] = useState<Booking | null>(null);
  const [reason, setReason] = useState('');
  const setCancel = (b: Booking | null) => {
    setReason('');
    setCancelState(b);
  };
  const bookings = useBookings(date);

  const remove = useClubMutation<Booking>(
    (b) => ({ path: `/bookings/${b.id}/cancel`, body: { reason: reason.trim() } }),
    {
      invalidate: ['bookings'],
      success: t('bookings.cancelled'),
      onSuccess: () => setCancel(null),
    },
  );

  const today = clubDay(club.timezone);
  return (
    <>
      <PageHeader
        title={t('bookings.title')}
        icon={CalendarClock}
        actions={
          <Button onClick={() => setAdding(true)} variant="emerald">
            <Plus className="h-4 w-4" />
            {t('bookings.add')}
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button
          size="icon"
          variant="outline"
          aria-label={t('bookings.prevDay')}
          onClick={() => setDate((d) => shiftDay(d, -1))}
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Input
          type="date"
          className="w-auto"
          value={date}
          onChange={(e) => e.target.value && setDate(e.target.value)}
        />
        <Button
          size="icon"
          variant="outline"
          aria-label={t('bookings.nextDay')}
          onClick={() => setDate((d) => shiftDay(d, 1))}
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
        {date !== today && (
          <Button variant="ghost" size="sm" onClick={() => setDate(today)}>
            {t('bookings.today')}
          </Button>
        )}
      </div>

      <Card className="overflow-hidden">
        {bookings.isPending ? (
          <Spinner className="h-40" />
        ) : bookings.isError ? (
          <div className="p-4">
            <ErrorBox error={bookings.error} onRetry={() => void bookings.refetch()} />
          </div>
        ) : bookings.data.length === 0 ? (
          <Empty>{t('bookings.empty')}</Empty>
        ) : (
          <ul className="divide-border divide-y">
            {bookings.data.map((b) => {
              const who = b.user
                ? (b.user.firstName ?? b.user.phone ?? t('bookings.miniApp'))
                : (b.customerName ?? '—');
              const phone = b.user ? b.user.phone : b.customerPhone;
              return (
                <li
                  key={b.id}
                  className={cn(
                    'flex items-start gap-4 px-5 py-3 text-sm',
                    b.status === 'CANCELLED' && 'opacity-60',
                  )}
                >
                  <div className="tabular w-24 shrink-0 pt-0.5 text-base font-bold sm:w-28">
                    {clubHm(b.startsAt, club.timezone)}–{clubHm(b.endsAt, club.timezone)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">
                      PC #{b.pc.number}{' '}
                      <span className="text-muted-foreground font-normal">· {b.pc.zone.name}</span>
                    </div>
                    <div className="flex items-center gap-1.5 truncate">
                      {b.user && (
                        <Smartphone
                          className="text-primary h-3.5 w-3.5 shrink-0"
                          aria-label={t('bookings.miniApp')}
                        />
                      )}
                      <span className="truncate">{who}</span>
                    </div>
                    <div className="text-muted-foreground text-xs">
                      {[
                        phone,
                        b.deposit !== '0' && t('bookings.deposit', { sum: formatSum(b.deposit) }),
                        b.cancelReason,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Badge tone={statusTone[b.status]}>{t(`bookings.status.${b.status}`)}</Badge>
                    {b.status === 'BOOKED' && (
                      <Button
                        size="icon"
                        variant="red"
                        aria-label={t('bookings.cancel')}
                        title={t('bookings.cancel')}
                        onClick={() => setCancel(b)}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Dialog
        open={cancel !== null}
        onClose={() => setCancel(null)}
        title={t('bookings.cancel')}
        footer={
          <>
            <Button variant="outline" onClick={() => setCancel(null)}>
              {t('common.close')}
            </Button>
            <Button
              variant="danger"
              loading={remove.isPending}
              disabled={reason.trim().length < 3}
              onClick={() => cancel && remove.mutate(cancel)}
            >
              {t('bookings.cancel')}
            </Button>
          </>
        }
      >
        <p className="text-sm">
          {cancel &&
            t(cancel.deposit !== '0' ? 'bookings.cancelConfirmDeposit' : 'bookings.cancelConfirm', {
              n: cancel.pc.number,
              time: clubHm(cancel.startsAt, club.timezone),
            })}
        </p>
        <Field className="mt-3" label={t('common.reason')} hint={t('common.reasonHint')}>
          <Input
            autoFocus
            maxLength={200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      </Dialog>

      {adding && (
        <AddBookingDialog
          date={date}
          onClose={() => setAdding(false)}
          onCreated={(d) => setDate(d)}
        />
      )}
    </>
  );
}

const DURATIONS = [60, 90, 120, 180, 240, 300, 360];

function AddBookingDialog({
  date: initialDate,
  onClose,
  onCreated,
}: {
  date: string;
  onClose: () => void;
  onCreated: (date: string) => void;
}) {
  const { club } = useClub();
  const zones = useZones();
  const pcs = usePcs();
  const [zoneId, setZoneId] = useState('');
  const [pcId, setPcId] = useState('');
  const [date, setDate] = useState(initialDate);
  const [time, setTime] = useState('18:00');
  const [duration, setDuration] = useState(120);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const zone = zoneId || zones.data?.[0]?.id || '';
  const zonePcs = (pcs.data ?? []).filter((p) => p.zoneId === zone);
  const timeOk = /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  const valid = !!zone && timeOk && name.trim().length > 0;

  const save = useClubMutation<void>(
    () => ({
      path: '/bookings',
      body: {
        ...(pcId ? { pcId } : { zoneId: zone }),
        startsAt: zonedToIso(date, time, club.timezone),
        durationMin: duration,
        customerName: name.trim(),
        ...(phone.trim() && { customerPhone: phone.trim() }),
      },
    }),
    {
      invalidate: ['bookings'],
      success: t('bookings.created'),
      onSuccess: () => {
        onCreated(date);
        onClose();
      },
    },
  );

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('bookings.add')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!valid} loading={save.isPending} onClick={() => save.mutate()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('settings.zone')}>
            <Select
              value={zone}
              onChange={(e) => {
                setZoneId(e.target.value);
                setPcId('');
              }}
            >
              {zones.data?.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('bookings.pc')}>
            <Select value={pcId} onChange={(e) => setPcId(e.target.value)}>
              <option value="">{t('bookings.anyPc')}</option>
              {zonePcs.map((p) => (
                <option key={p.id} value={p.id}>
                  PC #{p.number}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t('bookings.date')}>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label={t('bookings.time')} error={!timeOk ? t('settings.invalidTime') : null}>
            <Input value={time} placeholder="18:00" onChange={(e) => setTime(e.target.value)} />
          </Field>
          <Field label={t('bookings.duration')}>
            <Select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
              {DURATIONS.map((m) => (
                <option key={m} value={m}>
                  {t('bookings.hours', { h: m / 60 })}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={t('bookings.customerName')}>
          <Input value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('bookings.customerPhone')}>
          <Input
            type="tel"
            value={phone}
            placeholder="+998 90 123 45 67"
            onChange={(e) => setPhone(e.target.value)}
          />
        </Field>
        <p className="text-muted-foreground text-xs">{t('bookings.adminHint')}</p>
      </div>
    </Dialog>
  );
}
