'use client';

import { useState } from 'react';
import { Package as PackageIcon, Pencil, Plus, Trash2 } from 'lucide-react';
import { useClub } from '@/lib/club';
import { formatSum, sumInputToTiyin, tiyinToSumInput } from '@/lib/money';
import { useClubMutation, usePackages, useZones } from '@/lib/queries';
import { packageLength } from '@/lib/packages';
import { hhmmToMin, minToHhmm } from '@/lib/time';
import type { Package, Zone } from '@/lib/types';
import { t } from '@/i18n';
import {
  Button,
  Card,
  CardHeader,
  Dialog,
  Empty,
  ErrorBox,
  Field,
  Input,
  Select,
  Spinner,
  Switch,
} from '@/components/ui';

type Confirm = { text: string; run: () => void } | null;

/** Vaqt paketlari ("3 soat", "Tungi 08:00 gacha"): zona bo'yicha, narx startda bir martada olinadi. */
export function PackagesCard({ onConfirm }: { onConfirm: (c: Confirm) => void }) {
  const { isManager } = useClub();
  const packages = usePackages();
  const zones = useZones();
  const [edit, setEdit] = useState<Package | 'new' | null>(null);
  const zoneName = new Map((zones.data ?? []).map((z) => [z.id, z.name]));
  const toggle = useClubMutation<Package>(
    (p) => ({ path: `/packages/${p.id}`, method: 'PATCH', body: { isActive: !p.isActive } }),
    { invalidate: ['packages'] },
  );
  const remove = useClubMutation<Package>(
    (p) => ({ path: `/packages/${p.id}`, method: 'DELETE' }),
    { invalidate: ['packages'], success: t('common.saved') },
  );

  return (
    <Card>
      <CardHeader
        title={t('settings.packages')}
        icon={PackageIcon}
        tone="violet"
        action={
          isManager && (
            <Button
              size="sm"
              variant="outline"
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
        <p className="text-muted-foreground mb-2 text-xs">{t('settings.packagesHint')}</p>
        {packages.isPending && <Spinner />}
        {packages.isError && <ErrorBox error={packages.error} />}
        {packages.data?.length === 0 && <Empty>{t('common.empty')}</Empty>}
        <ul className="divide-border divide-y">
          {packages.data?.map((p) => (
            <li
              key={p.id}
              className={'flex items-center gap-2 py-2 text-sm' + (p.isActive ? '' : ' opacity-60')}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{p.name}</div>
                <div className="text-muted-foreground text-xs">
                  {zoneName.get(p.zoneId) ?? '—'} · {packageLength(p)}
                  {p.availableFromMin !== null &&
                    ' · ' +
                      t('settings.packageWindowValue', {
                        from: minToHhmm(p.availableFromMin),
                        to: minToHhmm(p.availableToMin),
                      })}
                </div>
              </div>
              <span className="tabular font-semibold">{formatSum(p.price)}</span>
              <Switch
                checked={p.isActive}
                disabled={!isManager || toggle.isPending}
                onChange={() => toggle.mutate(p)}
                label={t('common.active')}
              />
              {isManager && (
                <>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t('common.edit')}
                    onClick={() => setEdit(p)}
                  >
                    <Pencil className="h-4 w-4 text-sky-500" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t('common.delete')}
                    onClick={() =>
                      onConfirm({
                        text: t('settings.deletePackage', { name: p.name }),
                        run: () => remove.mutate(p),
                      })
                    }
                  >
                    <Trash2 className="text-danger h-4 w-4" />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
      {edit && zones.data && (
        <PackageDialog
          pkg={edit === 'new' ? null : edit}
          zones={zones.data}
          onClose={() => setEdit(null)}
        />
      )}
    </Card>
  );
}

function PackageDialog({
  pkg,
  zones,
  onClose,
}: {
  pkg: Package | null;
  zones: Zone[];
  onClose: () => void;
}) {
  const [zoneId, setZoneId] = useState(pkg?.zoneId ?? zones[0]?.id ?? '');
  const [name, setName] = useState(pkg?.name ?? '');
  const [price, setPrice] = useState(tiyinToSumInput(pkg?.price));
  const [kind, setKind] = useState<'duration' | 'until'>(
    pkg?.endsAtMin != null ? 'until' : 'duration',
  );
  const [hours, setHours] = useState(pkg?.durationMin ? String(pkg.durationMin / 60) : '3');
  const [until, setUntil] = useState(minToHhmm(pkg?.endsAtMin ?? null) || '08:00');
  const [windowed, setWindowed] = useState(pkg ? pkg.availableFromMin !== null : false);
  const [from, setFrom] = useState(minToHhmm(pkg?.availableFromMin ?? null) || '22:00');
  const [to, setTo] = useState(minToHhmm(pkg?.availableToMin ?? null) || '02:00');

  const tiyin = sumInputToTiyin(price);
  const durationMin = Math.round(Number(hours.replace(',', '.')) * 60);
  const durationOk = Number.isFinite(durationMin) && durationMin >= 30 && durationMin <= 1440;
  const untilMin = hhmmToMin(until);
  const fromMin = hhmmToMin(from);
  const toMin = hhmmToMin(to);
  const valid =
    name.trim().length > 0 &&
    !!tiyin &&
    tiyin !== '0' &&
    (kind === 'duration' ? durationOk : untilMin !== null) &&
    (!windowed || (fromMin !== null && toMin !== null));

  const save = useClubMutation<void>(
    () => {
      const body = {
        name: name.trim(),
        price: tiyin,
        durationMin: kind === 'duration' ? durationMin : null,
        endsAtMin: kind === 'until' ? untilMin : null,
        availableFromMin: windowed ? fromMin : null,
        availableToMin: windowed ? toMin : null,
      };
      return pkg
        ? { path: `/packages/${pkg.id}`, method: 'PATCH', body }
        : { path: '/packages', body: { ...body, zoneId } };
    },
    { invalidate: ['packages'], success: t('common.saved'), onSuccess: onClose },
  );

  return (
    <Dialog
      open
      onClose={onClose}
      title={pkg ? t('settings.editPackage') : t('settings.addPackage')}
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
          <Select value={zoneId} disabled={!!pkg} onChange={(e) => setZoneId(e.target.value)}>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('common.name')}>
          <Input
            value={name}
            maxLength={64}
            placeholder={t('settings.packageNamePlaceholder')}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label={t('common.price')} error={price && !tiyin ? t('common.invalidSum') : null}>
          <Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        </Field>
        <Field label={t('settings.packageKind')}>
          <Select value={kind} onChange={(e) => setKind(e.target.value as 'duration' | 'until')}>
            <option value="duration">{t('settings.packageKind.duration')}</option>
            <option value="until">{t('settings.packageKind.until')}</option>
          </Select>
        </Field>
        {kind === 'duration' ? (
          <Field
            label={t('settings.packageDuration')}
            hint={t('settings.packageDurationHint')}
            error={hours && !durationOk ? t('settings.packageDurationHint') : null}
          >
            <Input inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} />
          </Field>
        ) : (
          <Field
            label={t('settings.packageUntil')}
            hint={t('settings.packageUntilHint')}
            error={until && untilMin === null ? t('settings.invalidTime') : null}
          >
            <Input value={until} placeholder="08:00" onChange={(e) => setUntil(e.target.value)} />
          </Field>
        )}
        <div className="flex items-center gap-3 text-sm">
          <Switch checked={windowed} onChange={setWindowed} label={t('settings.packageWindow')} />
          {windowed ? t('settings.packageWindow') : t('settings.packageAnytime')}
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
              <Input value={to} placeholder="02:00" onChange={(e) => setTo(e.target.value)} />
            </Field>
          </div>
        )}
      </div>
    </Dialog>
  );
}
