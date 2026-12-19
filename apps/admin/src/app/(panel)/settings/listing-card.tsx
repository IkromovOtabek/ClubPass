'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Crosshair, MapPin, Trash2, Upload } from 'lucide-react';
import type { CircleMarker, Map as LeafletMap } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  CLUB_AMENITIES,
  MAX_CLUB_PHOTOS,
  MAX_CLUB_PHOTO_BYTES,
  type ClubAmenity,
  type UpdateClubListingInput,
} from '@clubpass/shared';
import { api } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { useClubMutation } from '@/lib/queries';
import { hhmmToMin, minToHhmm } from '@/lib/time';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorBox,
  Field,
  Input,
  Spinner,
  Switch,
} from '@/components/ui';

interface ClubListing {
  isListed: boolean;
  latitude: number | null;
  longitude: number | null;
  city: string | null;
  address: string | null;
  description: string | null;
  contactPhone: string | null;
  openMin: number | null;
  closeMin: number | null;
  amenities: ClubAmenity[];
  photos: { id: string; url: string }[];
}

/** Toshkent markazi — joy belgilanmagan bo'lsa xarita shu yerdan ochiladi */
const DEFAULT_CENTER: [number, number] = [41.3111, 69.2797];

/**
 * Mobil ilova katalogi: klub xaritadagi joyi, ish vaqti, qulayliklar va rasmlar.
 * O'qish — barcha xodimlar, o'zgartirish — faqat egasi.
 */
export function ListingCard() {
  const { club, base } = useClub();
  const query = useQuery({
    queryKey: clubKey(club.id, 'listing'),
    queryFn: () => api<ClubListing>(base + '/listing'),
  });
  return (
    <Card>
      <CardHeader title={t('listing.title')} icon={MapPin} tone="teal">
        <p className="text-muted-foreground text-xs">{t('listing.hint')}</p>
      </CardHeader>
      <div className="px-5 pb-5">
        {query.isPending && <Spinner />}
        {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
        {query.data && <ListingForm data={query.data} owner={club.role === 'OWNER'} />}
      </div>
    </Card>
  );
}

function ListingForm({ data, owner }: { data: ClubListing; owner: boolean }) {
  const [isListed, setIsListed] = useState(data.isListed);
  const [point, setPoint] = useState<[number, number] | null>(
    data.latitude !== null && data.longitude !== null ? [data.latitude, data.longitude] : null,
  );
  const [city, setCity] = useState(data.city ?? '');
  const [address, setAddress] = useState(data.address ?? '');
  const [phone, setPhone] = useState(data.contactPhone ?? '');
  const [description, setDescription] = useState(data.description ?? '');
  const [allDay, setAllDay] = useState(data.openMin === null);
  const [open, setOpen] = useState(minToHhmm(data.openMin ?? 600));
  const [close, setClose] = useState(minToHhmm(data.closeMin ?? 120));
  const [amenities, setAmenities] = useState<ClubAmenity[]>(data.amenities);
  const [geoError, setGeoError] = useState<string | null>(null);

  const openMin = hhmmToMin(open);
  const closeMin = hhmmToMin(close);
  const phoneOk = !phone.trim() || /^\+?\d{9,15}$/.test(phone.trim());
  const hoursOk = allDay || (openMin !== null && closeMin !== null);
  const valid = phoneOk && hoursOk && (!isListed || point !== null) && city.trim().length !== 1;

  const save = useClubMutation<UpdateClubListingInput>(
    (body) => ({ path: '/listing', method: 'PUT', body }),
    { invalidate: ['listing'], success: t('listing.saved') },
  );

  const submit = () => {
    const orNull = (v: string) => (v.trim() ? v.trim() : null);
    save.mutate({
      isListed,
      latitude: point ? point[0] : null,
      longitude: point ? point[1] : null,
      city: orNull(city),
      address: orNull(address),
      contactPhone: orNull(phone),
      description: orNull(description),
      openMin: allDay ? null : openMin,
      closeMin: allDay ? null : closeMin,
      amenities,
    });
  };

  const locate = () => {
    setGeoError(null);
    if (!navigator.geolocation) return setGeoError(t('listing.geoUnavailable'));
    navigator.geolocation.getCurrentPosition(
      (pos) => setPoint([round6(pos.coords.latitude), round6(pos.coords.longitude)]),
      () => setGeoError(t('listing.geoDenied')),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3 rounded-xl border px-4 py-3">
        <div>
          <div className="text-sm font-semibold">{t('listing.isListed')}</div>
          <div className="text-muted-foreground text-xs">{t('listing.isListedHint')}</div>
        </div>
        <Switch
          checked={isListed}
          disabled={!owner}
          onChange={setIsListed}
          label={t('listing.isListed')}
        />
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="font-medium">{t('listing.location')}</span>
          <div className="flex items-center gap-2">
            {point ? (
              <span className="text-muted-foreground font-mono text-xs">
                {point[0].toFixed(5)}, {point[1].toFixed(5)}
              </span>
            ) : (
              <Badge tone="amber">{t('listing.noLocation')}</Badge>
            )}
            {owner && (
              <Button size="sm" variant="outline" onClick={locate}>
                <Crosshair className="h-4 w-4" />
                {t('listing.myLocation')}
              </Button>
            )}
          </div>
        </div>
        <LocationPicker point={point} onPick={owner ? setPoint : undefined} />
        <span className="text-muted-foreground text-xs">
          {owner ? t('listing.mapHint') : t('listing.ownerOnly')}
        </span>
        {geoError && <span className="text-danger text-xs">{geoError}</span>}
        {isListed && !point && (
          <span className="text-danger text-xs">{t('listing.needLocation')}</span>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('listing.city')}>
          <Input
            value={city}
            disabled={!owner}
            maxLength={80}
            placeholder={t('listing.cityPlaceholder')}
            onChange={(e) => setCity(e.target.value)}
          />
        </Field>
        <Field label={t('listing.phone')} error={phoneOk ? null : t('listing.phoneInvalid')}>
          <Input
            value={phone}
            disabled={!owner}
            inputMode="tel"
            placeholder="+998901234567"
            onChange={(e) => setPhone(e.target.value)}
          />
        </Field>
        <Field label={t('listing.address')} className="sm:col-span-2">
          <Input
            value={address}
            disabled={!owner}
            maxLength={255}
            onChange={(e) => setAddress(e.target.value)}
          />
        </Field>
        <Field label={t('listing.description')} className="sm:col-span-2">
          <textarea
            value={description}
            disabled={!owner}
            maxLength={1000}
            rows={3}
            onChange={(e) => setDescription(e.target.value)}
            className="border-input bg-background focus-visible:ring-primary/40 rounded-lg border px-3 py-2 text-sm outline-none focus-visible:ring-2 disabled:opacity-60"
          />
        </Field>
      </div>

      <div className="flex flex-col gap-2 text-sm">
        <div className="flex items-center justify-between gap-3">
          <span className="font-medium">{t('listing.hours')}</span>
          <label className="flex items-center gap-2 text-xs">
            <Switch
              checked={allDay}
              disabled={!owner}
              onChange={setAllDay}
              label={t('listing.allDay')}
            />
            {t('listing.allDay')}
          </label>
        </div>
        {!allDay && (
          <div className="grid grid-cols-2 gap-3">
            <Field
              label={t('listing.opens')}
              error={openMin === null ? t('listing.timeInvalid') : null}
            >
              <Input
                type="time"
                value={open}
                disabled={!owner}
                onChange={(e) => setOpen(e.target.value)}
              />
            </Field>
            <Field
              label={t('listing.closes')}
              error={closeMin === null ? t('listing.timeInvalid') : null}
            >
              <Input
                type="time"
                value={close}
                disabled={!owner}
                onChange={(e) => setClose(e.target.value)}
              />
            </Field>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2 text-sm">
        <span className="font-medium">{t('listing.amenities')}</span>
        <div className="flex flex-wrap gap-2">
          {CLUB_AMENITIES.map((a) => {
            const on = amenities.includes(a);
            return (
              <button
                key={a}
                type="button"
                disabled={!owner}
                aria-pressed={on}
                onClick={() =>
                  setAmenities(on ? amenities.filter((x) => x !== a) : [...amenities, a])
                }
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed',
                  on ? 'border-primary bg-primary/10 text-primary' : 'hover:border-primary/50',
                )}
              >
                {t(`listing.amenity.${a}`)}
              </button>
            );
          })}
        </div>
      </div>

      {owner && (
        <div className="flex justify-end">
          <Button disabled={!valid} loading={save.isPending} onClick={submit}>
            {t('common.save')}
          </Button>
        </div>
      )}

      <Photos photos={data.photos} owner={owner} />
    </div>
  );
}

function Photos({ photos, owner }: { photos: ClubListing['photos']; owner: boolean }) {
  const [fileError, setFileError] = useState<string | null>(null);
  const upload = useClubMutation<File>(
    (file) => {
      const body = new FormData();
      body.append('file', file);
      return { path: '/listing/photos', body };
    },
    { invalidate: ['listing'] },
  );
  const remove = useClubMutation<string>(
    (id) => ({ path: '/listing/photos/' + id, method: 'DELETE' }),
    { invalidate: ['listing'] },
  );
  const pick = (file: File | undefined) => {
    setFileError(null);
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      return setFileError(t('listing.photoType'));
    }
    if (file.size > MAX_CLUB_PHOTO_BYTES) return setFileError(t('listing.photoSize'));
    upload.mutate(file);
  };
  const full = photos.length >= MAX_CLUB_PHOTOS;

  return (
    <div className="flex flex-col gap-2 text-sm">
      <div className="flex items-center justify-between">
        <span className="font-medium">{t('listing.photos')}</span>
        <span className="text-muted-foreground text-xs">
          {photos.length} / {MAX_CLUB_PHOTOS}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {photos.map((p, i) => (
          <div key={p.id} className="group relative aspect-video overflow-hidden rounded-lg border">
            <img src={'/api' + p.url} alt="" className="h-full w-full object-cover" />
            {i === 0 && (
              <Badge tone="blue" className="absolute bottom-1.5 left-1.5">
                {t('listing.cover')}
              </Badge>
            )}
            {owner && (
              <button
                type="button"
                aria-label={t('common.delete')}
                disabled={remove.isPending}
                onClick={() => remove.mutate(p.id)}
                className="bg-danger absolute top-1.5 right-1.5 rounded-full p-1 text-white opacity-90 hover:opacity-100"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))}
        {owner && !full && (
          <label className="hover:border-primary/50 flex aspect-video cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed text-center">
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              disabled={upload.isPending}
              onChange={(e) => {
                pick(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            {upload.isPending ? <Spinner /> : <Upload className="text-primary h-5 w-5" />}
            <span className="text-xs font-semibold">{t('listing.addPhoto')}</span>
          </label>
        )}
      </div>
      <span className="text-muted-foreground text-xs">{t('listing.photosHint')}</span>
      {fileError && <span className="text-danger text-xs">{fileError}</span>}
    </div>
  );
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** Leaflet + OpenStreetMap: bosilgan joyga marker qo'yiladi (kalit kerak emas) */
function LocationPicker({
  point,
  onPick,
}: {
  point: [number, number] | null;
  onPick?: (p: [number, number]) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const marker = useRef<CircleMarker | null>(null);
  const pickRef = useRef(onPick);
  useEffect(() => {
    pickRef.current = onPick;
  }, [onPick]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let disposed = false;
    void import('leaflet').then((L) => {
      if (disposed || !el.current) return;
      const m = L.map(el.current, { center: point ?? DEFAULT_CENTER, zoom: point ? 16 : 12 });
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap',
      }).addTo(m);
      m.on('click', (e) => pickRef.current?.([round6(e.latlng.lat), round6(e.latlng.lng)]));
      map.current = m;
      setReady(true);
    });
    return () => {
      disposed = true;
      map.current?.remove();
      map.current = null;
      marker.current = null;
    };
    // Xarita bir marta yaratiladi; nuqta quyidagi effektda yangilanadi
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ready || !map.current) return;
    void import('leaflet').then((L) => {
      const m = map.current;
      if (!m) return;
      if (!point) {
        marker.current?.remove();
        marker.current = null;
        return;
      }
      if (!marker.current) {
        marker.current = L.circleMarker(point, {
          radius: 10,
          color: '#fff',
          weight: 3,
          fillColor: '#ef4444',
          fillOpacity: 1,
        }).addTo(m);
      } else {
        marker.current.setLatLng(point);
      }
      if (!m.getBounds().contains(point)) m.setView(point, Math.max(m.getZoom(), 15));
    });
  }, [point, ready]);

  return <div ref={el} className="z-0 h-72 w-full overflow-hidden rounded-xl border" />;
}
