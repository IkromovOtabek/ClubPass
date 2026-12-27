'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import {
  KeyRound,
  MonitorUp,
  Pencil,
  Plus,
  Trash2,
  Settings,
  Building2,
  Clock,
  Layers,
  Monitor,
  Check,
  Image as ImageIcon,
  Upload,
} from 'lucide-react';
import { useClub } from '@/lib/club';
import { formatDateTime, formatSum, sumInputToTiyin, tiyinToSumInput } from '@/lib/money';
import { useClubMutation, usePcs, useTariffs, useZones } from '@/lib/queries';
import { PC_BACKGROUND_PRESETS, isPreset, pcBackgroundStyle } from '@/lib/pc-backgrounds';
import { cn } from '@/lib/cn';
import { BlockGrid } from '@/components/block-grid';
import { StaffCard } from './staff-card';
import { SecurityCard } from '@/components/security-card';
import { PackagesCard } from './packages-card';
import { PromoCodesCard } from './promo-card';
import { PricingCard } from './pricing-card';
import { PcSecurityCard } from './pc-security-card';
import { PcThemeCard } from './pc-theme-card';
import { AgentUpdateCard } from './agent-update-card';
import { SmartPlugsCard } from './smart-plugs-card';
import { ImportCard } from './import-card';
import { ListingCard } from './listing-card';
import { LicenseCard } from '@/components/license-card';
import { CloudLinkCard, GlavniyCard } from '@/components/glavniy';
import { useOffline } from '@/lib/local-server';
import { BlockedAppsCard } from '@/components/programs';
import { hhmmToMin, minToHhmm } from '@/lib/time';
import type { Pc, Tariff, Zone } from '@/lib/types';
import { WEEKDAY_BITS, WEEKEND_MASK } from '@clubpass/shared';
import { t, type TextKey } from '@/i18n';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Dialog,
  Empty,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
  Switch,
} from '@/components/ui';

/** Internetsiz serverda ishlamaydigan bloklar: Telegram, mobil katalog, bulut xizmatlari */
const ONLINE_ONLY = new Set(['listing', 'voice', 'promo', 'smartPlugs', 'import']);

type Confirm = { text: string; run: () => void } | null;

export default function SettingsPage() {
  const [confirm, setConfirm] = useState<Confirm>(null);
  const { isManager, club } = useClub();
  const offline = useOffline();
  return (
    <>
      <PageHeader title={t('settings.title')} icon={Settings} />
      <BlockGrid
        page="settings"
        blocks={[
          ...(offline
            ? [{ id: 'license', title: t('license.title'), span: 12, node: <LicenseCard /> }]
            : []),
          ...(isManager
            ? [
                offline
                  ? {
                      id: 'cloudLink',
                      title: t('cloudLink.title'),
                      span: 12,
                      node: <CloudLinkCard />,
                    }
                  : { id: 'glavniy', title: t('glavniy.title'), span: 12, node: <GlavniyCard /> },
              ]
            : []),
          { id: 'club', title: t('settings.club'), span: 6, node: <ClubCard /> },
          { id: 'security', title: t('security.title'), span: 6, node: <SecurityCard /> },
          { id: 'listing', title: t('settings.listing'), span: 12, node: <ListingCard /> },
          { id: 'background', title: t('settings.background'), span: 6, node: <BackgroundCard /> },
          { id: 'pcTheme', title: t('settings.pcTheme'), span: 12, node: <PcThemeCard /> },
          {
            id: 'zones',
            title: t('settings.zones'),
            span: 6,
            node: <ZonesCard onConfirm={setConfirm} />,
          },
          {
            id: 'tariffs',
            title: t('settings.tariffs'),
            span: 6,
            node: <TariffsCard onConfirm={setConfirm} />,
          },
          ...(isManager
            ? [{ id: 'pricing', title: t('pricing.title'), span: 6, node: <PricingCard /> }]
            : []),
          {
            id: 'packages',
            title: t('settings.packages'),
            span: 6,
            node: <PackagesCard onConfirm={setConfirm} />,
          },
          ...(isManager
            ? [
                {
                  id: 'promo',
                  title: t('promo.title'),
                  span: 6,
                  node: <PromoCodesCard onConfirm={setConfirm} />,
                },
              ]
            : []),
          {
            id: 'pcSecurity',
            title: t('pcsec.title'),
            span: 6,
            node: <PcSecurityCard />,
          },
          {
            id: 'agentUpdate',
            title: t('agentUpd.title'),
            span: 6,
            node: <AgentUpdateCard />,
          },
          {
            id: 'smartPlugs',
            title: t('plugs.title'),
            span: 6,
            node: <SmartPlugsCard />,
          },
          {
            id: 'blockedApps',
            title: t('programs.blockedTitle'),
            span: 6,
            node: <BlockedAppsCard />,
          },
          {
            id: 'pcs',
            title: t('settings.pcs'),
            span: 12,
            node: <PcsCard onConfirm={setConfirm} />,
          },
          ...(club.role === 'OWNER'
            ? [{ id: 'import', title: t('import.title'), span: 6, node: <ImportCard /> }]
            : []),
          ...(isManager
            ? [
                {
                  id: 'staff',
                  title: t('staff.title'),
                  span: 12,
                  node: <StaffCard onConfirm={setConfirm} />,
                },
              ]
            : []),
        ].filter((b) => !offline || !ONLINE_ONLY.has(b.id))}
      />
      <Dialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={t('common.confirm')}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirm(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                confirm?.run();
                setConfirm(null);
              }}
            >
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className="text-sm">{confirm?.text}</p>
      </Dialog>
    </>
  );
}

// --- Kompyuter ekrani foni ---

function BackgroundCard() {
  const { club, can } = useClub();
  const qc = useQueryClient();
  const owner = can('OWNER');
  const current = club.pcBackground;
  const [url, setUrl] = useState(current?.startsWith('https://') ? current : '');
  const urlOk = /^https:\/\/\S+$/.test(url.trim());
  const [dragOver, setDragOver] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const upload = useClubMutation<File>(
    (file) => {
      const form = new FormData();
      form.append('file', file);
      return { path: '/background', body: form };
    },
    {
      success: t('settings.bgUploaded'),
      onSuccess: () => void qc.invalidateQueries({ queryKey: ['clubs'] }),
    },
  );
  const pickFile = (file: File | undefined) => {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setFileError(t('settings.bgFileType'));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setFileError(t('settings.bgFileSize'));
      return;
    }
    setFileError(null);
    upload.mutate(file);
  };

  const save = useClubMutation<string | null>(
    (pcBackground) => ({ path: '', method: 'PATCH', body: { pcBackground } }),
    {
      success: t('common.saved'),
      onSuccess: () => void qc.invalidateQueries({ queryKey: ['clubs'] }),
    },
  );
  const selected = current ?? 'neon';

  return (
    <Card>
      <CardHeader title={t('settings.background')} icon={ImageIcon} tone="sky">
        <p className="text-muted-foreground text-xs">{t('settings.backgroundHint')}</p>
      </CardHeader>
      <div className="flex flex-col gap-4 px-5 pb-5">
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
          {PC_BACKGROUND_PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              disabled={!owner || save.isPending}
              onClick={() => save.mutate(p === 'neon' ? null : p)}
              className={cn(
                'group flex flex-col gap-1.5 text-left disabled:cursor-not-allowed',
                !owner && 'opacity-80',
              )}
            >
              <div
                className={cn(
                  'relative aspect-video w-full overflow-hidden rounded-lg ring-2 transition',
                  selected === p ? 'ring-primary' : 'ring-transparent group-hover:ring-border',
                )}
                style={pcBackgroundStyle(p)}
              >
                {selected === p && (
                  <Check className="bg-primary text-primary-foreground absolute top-1.5 right-1.5 h-5 w-5 rounded-full p-0.5" />
                )}
              </div>
              <span className="text-xs font-semibold">{t(`settings.bg.${p}`)}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">{t('settings.bgCustom')}</span>
          <label
            onDragOver={(e) => {
              if (!owner) return;
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (owner) pickFile(e.dataTransfer.files[0]);
            }}
            className={cn(
              'flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors',
              owner ? 'cursor-pointer' : 'cursor-not-allowed opacity-60',
              dragOver ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50',
            )}
          >
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              disabled={!owner || upload.isPending}
              onChange={(e) => {
                pickFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            {upload.isPending ? (
              <span className="border-primary h-6 w-6 animate-spin rounded-full border-2 border-t-transparent" />
            ) : (
              <Upload className="text-primary h-6 w-6" />
            )}
            <span className="font-semibold">{t('settings.bgUpload')}</span>
            <span className="text-muted-foreground text-xs">{t('settings.bgUploadHint')}</span>
          </label>
          {fileError && <span className="text-danger text-xs">{fileError}</span>}
        </div>
        <Field
          label={t('settings.bgUrl')}
          error={url.trim() && !urlOk ? t('settings.bgUrlInvalid') : null}
        >
          <div className="flex gap-2">
            <Input
              value={url}
              disabled={!owner}
              placeholder="https://…/fon.jpg"
              onChange={(e) => setUrl(e.target.value)}
            />
            <Button
              disabled={!owner || !urlOk}
              loading={save.isPending}
              onClick={() => save.mutate(url.trim())}
            >
              {t('settings.bgApply')}
            </Button>
          </div>
        </Field>
        {current && !isPreset(current) && (
          <div className="flex items-center gap-3">
            <div
              className="ring-primary aspect-video w-40 rounded-lg ring-2"
              style={pcBackgroundStyle(current)}
            />
            <div className="flex flex-col items-start gap-1">
              <Badge tone="blue">{t('settings.bgCurrent')}</Badge>
              {owner && (
                <Button size="sm" variant="outline" onClick={() => save.mutate(null)}>
                  {t('settings.bgReset')}
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

// --- Klub va PIN ---

function ClubCard() {
  const { club, can } = useClub();
  const qc = useQueryClient();
  const owner = can('OWNER');
  const [name, setName] = useState(club.name);
  const [address, setAddress] = useState(club.address ?? '');
  const [timezone, setTimezone] = useState(club.timezone);
  const [deposit, setDeposit] = useState(String(club.bookingDepositMinutes ?? 60));
  const depositMin = Number(deposit);
  const depositOk = /^\d{1,3}$/.test(deposit) && depositMin <= 240;
  // Keshbek foizda (5 = 5%), tug'ilgan kun bonusi so'mda
  const [cashback, setCashback] = useState(String((club.cashbackBps ?? 0) / 100));
  const cashbackBps = Math.round(Number(cashback.replace(',', '.')) * 100);
  const cashbackOk = Number.isFinite(cashbackBps) && cashbackBps >= 0 && cashbackBps <= 5000;
  const [birthday, setBirthday] = useState(tiyinToSumInput(club.birthdayBonus ?? '0'));
  const birthdayTiyin = birthday.trim() === '' ? '0' : sumInputToTiyin(birthday);
  const [pin, setPin] = useState('');
  const onSaved = () => void qc.invalidateQueries({ queryKey: ['clubs'] });

  const save = useClubMutation<void>(
    () => ({
      path: '',
      method: 'PATCH',
      body: {
        name: name.trim(),
        address: address.trim() || null,
        timezone: timezone.trim(),
        bookingDepositMinutes: depositMin,
        cashbackBps,
        birthdayBonus: birthdayTiyin,
      },
    }),
    { success: t('common.saved'), onSuccess: onSaved },
  );
  const savePin = useClubMutation<string | null>(
    (agentPin) => ({ path: '', method: 'PATCH', body: { agentPin } }),
    {
      success: t('common.saved'),
      onSuccess: () => {
        setPin('');
        onSaved();
      },
    },
  );
  const pinOk = /^\d{4,8}$/.test(pin);

  return (
    <Card>
      <CardHeader title={t('settings.club')} icon={Building2} tone="amber">
        {!owner && <p className="text-muted-foreground text-xs">{t('settings.ownerOnly')}</p>}
      </CardHeader>
      <div className="flex flex-col gap-3 px-5 pb-5">
        <Field label={t('settings.clubName')}>
          <Input
            value={name}
            disabled={!owner}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label={t('settings.address')}>
          <Input
            value={address}
            disabled={!owner}
            maxLength={255}
            onChange={(e) => setAddress(e.target.value)}
          />
        </Field>
        <Field label={t('settings.timezone')}>
          <Input value={timezone} disabled={!owner} onChange={(e) => setTimezone(e.target.value)} />
        </Field>
        <Field
          label={t('settings.bookingDeposit')}
          hint={t('settings.bookingDepositHint')}
          error={!depositOk ? t('settings.bookingDepositInvalid') : null}
        >
          <Input
            inputMode="numeric"
            value={deposit}
            disabled={!owner}
            onChange={(e) => setDeposit(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field
            label={t('settings.cashback')}
            hint={t('settings.cashbackHint')}
            error={!cashbackOk ? t('settings.cashbackInvalid') : null}
          >
            <Input
              inputMode="decimal"
              value={cashback}
              disabled={!owner}
              onChange={(e) => setCashback(e.target.value)}
            />
          </Field>
          <Field
            label={t('settings.birthdayBonus')}
            hint={t('settings.birthdayBonusHint')}
            error={birthdayTiyin === null ? t('common.invalidSum') : null}
          >
            <Input
              inputMode="decimal"
              value={birthday}
              disabled={!owner}
              onChange={(e) => setBirthday(e.target.value)}
            />
          </Field>
        </div>
        {owner && (
          <Button
            className="self-start"
            disabled={
              name.trim().length < 2 ||
              !timezone.trim() ||
              !depositOk ||
              !cashbackOk ||
              birthdayTiyin === null
            }
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('common.save')}
          </Button>
        )}

        <div className="border-border mt-2 flex flex-col gap-3 border-t pt-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-sm font-medium">
              <KeyRound className="h-4 w-4" />
              {t('settings.pin')}
            </span>
            <Badge tone={club.hasAgentPin ? 'green' : 'amber'}>
              {club.hasAgentPin ? t('settings.pinSet') : t('settings.pinNotSet')}
            </Badge>
          </div>
          <p className="text-muted-foreground text-xs">{t('settings.pinHint')}</p>
          {owner && (
            <div className="flex flex-wrap gap-2">
              <Input
                className="w-40"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                placeholder={t('settings.pinNew')}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
              />
              <Button
                disabled={!pinOk}
                loading={savePin.isPending}
                onClick={() => savePin.mutate(pin)}
              >
                {t('common.save')}
              </Button>
              {club.hasAgentPin && (
                <Button
                  variant="ghost"
                  className="text-danger"
                  onClick={() => savePin.mutate(null)}
                >
                  {t('settings.pinRemove')}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

// --- Zonalar ---

function ZonesCard({ onConfirm }: { onConfirm: (c: Confirm) => void }) {
  const { isManager } = useClub();
  const zones = useZones();
  const [edit, setEdit] = useState<Zone | 'new' | null>(null);
  const remove = useClubMutation<Zone>((z) => ({ path: `/zones/${z.id}`, method: 'DELETE' }), {
    invalidate: ['zones'],
    success: t('common.saved'),
  });
  return (
    <Card>
      <CardHeader
        title={t('settings.zones')}
        icon={Layers}
        tone="violet"
        action={
          isManager && (
            <Button size="sm" variant="emerald" onClick={() => setEdit('new')}>
              <Plus className="h-4 w-4" />
              {t('common.add')}
            </Button>
          )
        }
      />
      <div className="px-5 pb-4">
        {isManager && (
          <p className="text-muted-foreground mb-1 text-xs">{t('settings.zonesHint')}</p>
        )}
        {zones.isPending && <Spinner />}
        {zones.isError && <ErrorBox error={zones.error} />}
        {zones.data?.length === 0 && <Empty>{t('common.empty')}</Empty>}
        <ul className="divide-border divide-y">
          {zones.data?.map((z) => (
            <li key={z.id} className="flex items-center gap-2 py-2 text-sm">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-violet-500/12 text-violet-600 dark:text-violet-400">
                <Monitor className="h-3.5 w-3.5" />
              </span>
              <span className="flex-1 font-medium">{z.name}</span>
              <span className="text-muted-foreground text-xs">
                {t('settings.zoneCounts', { pcs: z._count.pcs, tariffs: z._count.tariffs })}
              </span>
              {isManager && (
                <>
                  <Button
                    size="icon"
                    variant="blue"
                    aria-label={t('settings.renameZone')}
                    title={t('settings.renameZone')}
                    onClick={() => setEdit(z)}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="red"
                    aria-label={t('common.delete')}
                    onClick={() =>
                      onConfirm({
                        text: t('settings.deleteZone', { name: z.name }),
                        run: () => remove.mutate(z),
                      })
                    }
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
      {edit && <ZoneDialog zone={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </Card>
  );
}

function ZoneDialog({ zone, onClose }: { zone: Zone | null; onClose: () => void }) {
  const [name, setName] = useState(zone?.name ?? '');
  const save = useClubMutation<void>(
    () => ({
      path: zone ? `/zones/${zone.id}` : '/zones',
      method: zone ? 'PATCH' : 'POST',
      body: { name: name.trim() },
    }),
    { invalidate: ['zones'], success: t('common.saved'), onSuccess: onClose },
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('settings.zone')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!name.trim()} loading={save.isPending} onClick={() => save.mutate()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <Field label={t('common.name')}>
        <Input value={name} maxLength={64} autoFocus onChange={(e) => setName(e.target.value)} />
      </Field>
    </Dialog>
  );
}

// --- Tariflar ---

function TariffsCard({ onConfirm }: { onConfirm: (c: Confirm) => void }) {
  const { isManager } = useClub();
  const tariffs = useTariffs();
  const zones = useZones();
  const [edit, setEdit] = useState<Tariff | 'new' | null>(null);
  const zoneName = new Map((zones.data ?? []).map((z) => [z.id, z.name]));
  const toggle = useClubMutation<Tariff>(
    (tr) => ({ path: `/tariffs/${tr.id}`, method: 'PATCH', body: { isActive: !tr.isActive } }),
    { invalidate: ['tariffs'] },
  );
  const remove = useClubMutation<Tariff>(
    (tr) => ({ path: `/tariffs/${tr.id}`, method: 'DELETE' }),
    {
      invalidate: ['tariffs', 'zones'],
      success: t('common.saved'),
    },
  );
  return (
    <Card>
      <CardHeader
        title={t('settings.tariffs')}
        icon={Clock}
        tone="warning"
        action={
          isManager && (
            <Button
              size="sm"
              variant="emerald"
              disabled={!zones.data?.length}
              onClick={() => setEdit('new')}
            >
              <Plus className="h-4 w-4" />
              {t('common.add')}
            </Button>
          )
        }
      />
      <div className="px-5 pb-4">
        {tariffs.isPending && <Spinner />}
        {tariffs.isError && <ErrorBox error={tariffs.error} />}
        {tariffs.data?.length === 0 && <Empty>{t('common.empty')}</Empty>}
        <ul className="divide-border divide-y">
          {tariffs.data?.map((tr) => (
            <li
              key={tr.id}
              className={
                'flex items-center gap-2 py-2 text-sm' + (tr.isActive ? '' : ' opacity-60')
              }
            >
              <div className="flex-1">
                <div className="font-medium">{tr.name}</div>
                <div className="text-muted-foreground text-xs">
                  {zoneName.get(tr.zoneId) ?? '—'} ·{' '}
                  {tr.activeFromMin === null
                    ? t('settings.allDay')
                    : minToHhmm(tr.activeFromMin) + '–' + minToHhmm(tr.activeToMin)}
                  {tr.weekdays !== null && ' · ' + weekdaysLabel(tr.weekdays)}
                </div>
              </div>
              <span className="tabular">{formatSum(tr.pricePerHour)}/soat</span>
              <Switch
                checked={tr.isActive}
                disabled={!isManager || toggle.isPending}
                onChange={() => toggle.mutate(tr)}
                label={t('common.active')}
              />
              {isManager && (
                <>
                  <Button
                    size="icon"
                    variant="blue"
                    aria-label={t('common.edit')}
                    onClick={() => setEdit(tr)}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="red"
                    aria-label={t('common.delete')}
                    onClick={() =>
                      onConfirm({
                        text: t('settings.deleteTariff', { name: tr.name }),
                        run: () => remove.mutate(tr),
                      })
                    }
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
      {edit && zones.data && (
        <TariffDialog
          tariff={edit === 'new' ? null : edit}
          zones={zones.data}
          onClose={() => setEdit(null)}
        />
      )}
    </Card>
  );
}

function TariffDialog({
  tariff,
  zones,
  onClose,
}: {
  tariff: Tariff | null;
  zones: Zone[];
  onClose: () => void;
}) {
  const [zoneId, setZoneId] = useState(tariff?.zoneId ?? zones[0]?.id ?? '');
  const [name, setName] = useState(tariff?.name ?? '');
  const [price, setPrice] = useState(tiyinToSumInput(tariff?.pricePerHour));
  const [windowed, setWindowed] = useState(tariff ? tariff.activeFromMin !== null : false);
  const [from, setFrom] = useState(minToHhmm(tariff?.activeFromMin ?? null));
  const [to, setTo] = useState(minToHhmm(tariff?.activeToMin ?? null));
  /** null — har kuni */
  const [weekdays, setWeekdays] = useState<number | null>(tariff?.weekdays ?? null);
  const tiyin = sumInputToTiyin(price);
  const fromMin = hhmmToMin(from);
  const toMin = hhmmToMin(to);
  const windowOk = !windowed || (fromMin !== null && toMin !== null);
  const valid = name.trim().length > 0 && !!tiyin && tiyin !== '0' && windowOk && weekdays !== 0;

  const save = useClubMutation<void>(
    () => {
      const body = {
        name: name.trim(),
        pricePerHour: tiyin,
        activeFromMin: windowed ? fromMin : null,
        activeToMin: windowed ? toMin : null,
        weekdays,
      };
      return tariff
        ? { path: `/tariffs/${tariff.id}`, method: 'PATCH', body }
        : { path: '/tariffs', body: { ...body, zoneId } };
    },
    { invalidate: ['tariffs', 'zones'], success: t('common.saved'), onSuccess: onClose },
  );

  return (
    <Dialog
      open
      onClose={onClose}
      title={tariff ? t('settings.editTariff') : t('settings.addTariff')}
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
        <Field label={t('settings.zone')}>
          <Select value={zoneId} disabled={!!tariff} onChange={(e) => setZoneId(e.target.value)}>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('common.name')}>
          <Input value={name} maxLength={64} autoFocus onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field
          label={t('settings.perHour')}
          error={price && !tiyin ? t('common.invalidSum') : null}
        >
          <Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        </Field>
        <div className="flex items-center gap-3 text-sm">
          <Switch checked={windowed} onChange={setWindowed} label={t('settings.window')} />
          {windowed ? t('settings.window') : t('settings.allDay')}
        </div>
        {windowed && (
          <div className="grid grid-cols-2 gap-3">
            <Field
              label={t('settings.windowFrom')}
              error={from && fromMin === null ? t('settings.invalidTime') : null}
            >
              <Input value={from} placeholder="22:00" onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field
              label={t('settings.windowTo')}
              error={to && toMin === null ? t('settings.invalidTime') : null}
            >
              <Input value={to} placeholder="08:00" onChange={(e) => setTo(e.target.value)} />
            </Field>
          </div>
        )}
        <div className="flex items-center gap-3 text-sm">
          <Switch
            checked={weekdays !== null}
            onChange={(on) => setWeekdays(on ? WEEKEND_MASK : null)}
            label={t('settings.weekdays')}
          />
          {weekdays !== null ? t('settings.weekdays') : t('settings.everyDay')}
        </div>
        {weekdays !== null && (
          <div className="flex flex-col gap-1.5">
            <div className="grid grid-cols-7 gap-1">
              {WEEKDAY_BITS.map((bit, i) => (
                <button
                  key={bit}
                  type="button"
                  aria-pressed={(weekdays & bit) !== 0}
                  onClick={() => setWeekdays(weekdays ^ bit)}
                  className={cn(
                    'rounded-lg border py-1.5 text-xs font-semibold',
                    (weekdays & bit) !== 0
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border text-muted-foreground',
                  )}
                >
                  {t(`weekday.${i}` as TextKey)}
                </button>
              ))}
            </div>
            <span className="text-muted-foreground text-xs">
              {weekdays === 0 ? t('settings.weekdaysNone') : t('settings.weekdaysHint')}
            </span>
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** Hafta kunlari qisqa ro'yxati: "Sh, Ya" */
function weekdaysLabel(mask: number): string {
  return WEEKDAY_BITS.map((bit, i) => ((mask & bit) !== 0 ? t(`weekday.${i}` as TextKey) : null))
    .filter(Boolean)
    .join(', ');
}

// --- Kompyuterlar ---

function PcsCard({ onConfirm }: { onConfirm: (c: Confirm) => void }) {
  const { isManager } = useClub();
  const pcs = usePcs();
  const zones = useZones();
  const [edit, setEdit] = useState<Pc | 'new' | null>(null);
  const [pairing, setPairing] = useState<{ pc: Pc; code: string; expiresAt: string } | null>(null);
  const zoneName = new Map((zones.data ?? []).map((z) => [z.id, z.name]));
  const remove = useClubMutation<Pc>((pc) => ({ path: `/pcs/${pc.id}`, method: 'DELETE' }), {
    invalidate: ['pcs', 'zones'],
    success: t('common.saved'),
  });
  const pair = useClubMutation<Pc, { code: string; expiresAt: string }>(
    (pc) => ({ path: `/pcs/${pc.id}/pairing-code` }),
    { onSuccess: (r, pc) => setPairing({ pc, ...r }) },
  );

  return (
    <Card>
      <CardHeader
        title={t('settings.pcs')}
        icon={Monitor}
        tone="sky"
        action={
          isManager && (
            <div className="flex flex-wrap gap-2">
              <Link
                href="/connect"
                className="bg-primary text-primary-foreground inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium"
              >
                <MonitorUp className="h-4 w-4" />
                {t('connect.settingsLink')}
              </Link>
              <Button
                size="sm"
                variant="emerald"
                disabled={!zones.data?.length}
                onClick={() => setEdit('new')}
              >
                <Plus className="h-4 w-4" />
                {t('settings.addPc')}
              </Button>
            </div>
          )
        }
      />
      <div className="px-5 pb-4">
        {pcs.isPending && <Spinner />}
        {pcs.isError && <ErrorBox error={pcs.error} />}
        {pcs.data?.length === 0 && <Empty>{t('common.empty')}</Empty>}
        <ul className="divide-border divide-y">
          {pcs.data?.map((pc) => (
            <li key={pc.id} className="flex items-center gap-2 py-2 text-sm">
              <span className="w-14 font-medium">#{pc.number}</span>
              <span className="text-muted-foreground flex-1 text-xs">
                {zoneName.get(pc.zoneId) ?? '—'}
              </span>
              {!pc.hasAgent && <Badge tone="amber">{t('pc.noAgent')}</Badge>}
              <Badge>{t(`pc.status.${pc.status}`)}</Badge>
              {isManager && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    loading={pair.isPending && pair.variables?.id === pc.id}
                    onClick={() => pair.mutate(pc)}
                  >
                    {t('settings.pairingCode')}
                  </Button>
                  <Button
                    size="icon"
                    variant="blue"
                    aria-label={t('common.edit')}
                    onClick={() => setEdit(pc)}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="red"
                    aria-label={t('common.delete')}
                    onClick={() =>
                      onConfirm({
                        text: t('settings.deletePc', { n: pc.number }),
                        run: () => remove.mutate(pc),
                      })
                    }
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
      {edit && zones.data && (
        <PcDialog
          pc={edit === 'new' ? null : edit}
          zones={zones.data}
          onClose={() => setEdit(null)}
        />
      )}
      <Dialog
        open={!!pairing}
        onClose={() => setPairing(null)}
        title={pairing ? t('settings.pairing') + ' — PC #' + pairing.pc.number : ''}
        footer={<Button onClick={() => setPairing(null)}>{t('common.close')}</Button>}
      >
        {pairing && (
          <div className="flex flex-col gap-3">
            <div className="bg-muted rounded-md py-4 text-center font-mono text-3xl font-bold tracking-[0.3em] select-all">
              {pairing.code}
            </div>
            <p className="text-muted-foreground text-sm">
              {t('settings.pairingHint', {
                code: pairing.code,
                until: formatDateTime(pairing.expiresAt),
              })}
            </p>
          </div>
        )}
      </Dialog>
    </Card>
  );
}

function PcDialog({ pc, zones, onClose }: { pc: Pc | null; zones: Zone[]; onClose: () => void }) {
  const [zoneId, setZoneId] = useState(pc?.zoneId ?? zones[0]?.id ?? '');
  const [number, setNumber] = useState(pc ? String(pc.number) : '');
  const [mac, setMac] = useState(pc?.macAddress ?? '');
  const n = Number(number);
  const macOk = mac.trim() === '' || MAC_RE.test(mac.trim());
  const valid = Number.isInteger(n) && n >= 1 && n <= 9999 && !!zoneId && macOk;
  const save = useClubMutation<void>(
    () => ({
      path: pc ? `/pcs/${pc.id}` : '/pcs',
      method: pc ? 'PATCH' : 'POST',
      body: pc ? { zoneId, number: n, macAddress: mac.trim() || null } : { zoneId, number: n },
    }),
    { invalidate: ['pcs', 'zones'], success: t('common.saved'), onSuccess: onClose },
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={pc ? t('pc.title', { n: pc.number }) : t('settings.addPc')}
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
        <Field label={t('settings.pcNumber')}>
          <Input
            inputMode="numeric"
            autoFocus
            value={number}
            onChange={(e) => setNumber(e.target.value.replace(/\D/g, '').slice(0, 4))}
          />
        </Field>
        <Field label={t('settings.zone')}>
          <Select value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </Select>
        </Field>
        {pc && (
          <Field
            label={t('settings.mac')}
            hint={t('settings.macHint')}
            error={macOk ? null : t('settings.macInvalid')}
          >
            <Input
              className="font-mono"
              value={mac}
              placeholder="AA:BB:CC:DD:EE:FF"
              maxLength={17}
              onChange={(e) => setMac(e.target.value)}
            />
          </Field>
        )}
      </div>
    </Dialog>
  );
}

const MAC_RE = /^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/;
