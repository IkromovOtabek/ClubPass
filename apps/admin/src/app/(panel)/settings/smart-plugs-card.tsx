'use client';

import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plug, RefreshCw } from 'lucide-react';
import {
  TUYA_REGION_KEYS,
  type PowerIntegrationView,
  type SmartPlugDevice,
  type TuyaRegion,
} from '@clubpass/shared';
import { api } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { useClubMutation, usePcs } from '@/lib/queries';
import { t } from '@/i18n';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Empty,
  ErrorBox,
  Field,
  Input,
  Select,
  Spinner,
} from '@/components/ui';

/**
 * Aqlli rozetkalar (Tuya / Smart Life): klubda yoniq kompyuter bo'lmasa ham PC'ni yoqish —
 * rozetka o'chirib-yoqiladi, BIOS "tok kelsa yoqil" bilan PC ishga tushadi. Sozlash — faqat egasi.
 */
export function SmartPlugsCard() {
  const { club, base } = useClub();
  const owner = club.role === 'OWNER';
  const integration = useQuery({
    queryKey: clubKey(club.id, 'powerIntegration'),
    queryFn: () => api<PowerIntegrationView | null>(base + '/power-integration'),
  });
  const [editing, setEditing] = useState(false);
  const view = integration.data ?? null;

  return (
    <Card>
      <CardHeader title={t('plugs.title')} icon={Plug} tone="success">
        <p className="text-muted-foreground text-xs">{t('plugs.hint')}</p>
      </CardHeader>
      <div className="flex flex-col gap-3 px-5 pb-4">
        {integration.isPending && <Spinner />}
        {integration.isError && <ErrorBox error={integration.error} />}
        {integration.isSuccess && (!view || editing) && owner && (
          <IntegrationForm view={view} onDone={() => setEditing(false)} />
        )}
        {integration.isSuccess && !view && !owner && <Empty>{t('plugs.notConnected')}</Empty>}
        {view && !editing && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div>
                <div className="font-medium">
                  Tuya · {view.region} · <span className="font-mono">{view.clientId}</span>
                </div>
                <div className="text-muted-foreground text-xs">{t('plugs.connected')}</div>
              </div>
              {owner && (
                <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                  {t('common.edit')}
                </Button>
              )}
            </div>
            {owner && <DevicesList />}
          </>
        )}
        <p className="text-muted-foreground text-xs">{t('plugs.bios')}</p>
      </div>
    </Card>
  );
}

function IntegrationForm({
  view,
  onDone,
}: {
  view: PowerIntegrationView | null;
  onDone: () => void;
}) {
  const [region, setRegion] = useState<TuyaRegion>(view?.region ?? 'EU');
  const [clientId, setClientId] = useState(view?.clientId ?? '');
  const [secret, setSecret] = useState('');
  const save = useClubMutation<void>(
    () => ({
      path: '/power-integration',
      method: 'PUT',
      body: {
        provider: 'TUYA',
        region,
        clientId: clientId.trim(),
        ...(secret.trim() && { clientSecret: secret.trim() }),
      },
    }),
    {
      invalidate: ['powerIntegration', 'powerDevices'],
      success: t('plugs.saved'),
      onSuccess: () => {
        setSecret('');
        onDone();
      },
    },
  );
  const remove = useClubMutation<void>(() => ({ path: '/power-integration', method: 'DELETE' }), {
    invalidate: ['powerIntegration', 'powerDevices', 'pcs'],
    onSuccess: onDone,
  });
  const sameId = view?.clientId === clientId.trim();
  const valid = /^[a-z0-9]{8,64}$/i.test(clientId.trim()) && (secret.trim().length >= 16 || sameId);

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (valid) save.mutate();
      }}
    >
      <p className="bg-muted/50 rounded-md px-3 py-2 text-xs">{t('plugs.howTo')}</p>
      <Field label={t('plugs.region')}>
        <Select value={region} onChange={(e) => setRegion(e.target.value as TuyaRegion)}>
          {TUYA_REGION_KEYS.map((r) => (
            <option key={r} value={r}>
              {t(`plugs.region.${r}`)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Access ID">
        <Input value={clientId} maxLength={64} onChange={(e) => setClientId(e.target.value)} />
      </Field>
      <Field label="Access Secret" hint={view && sameId ? t('plugs.secretKeep') : undefined}>
        <Input
          type="password"
          autoComplete="off"
          value={secret}
          maxLength={128}
          onChange={(e) => setSecret(e.target.value)}
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!valid} loading={save.isPending}>
          {t('plugs.connect')}
        </Button>
        {view && (
          <>
            <Button type="button" variant="outline" onClick={onDone}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="red"
              className="text-danger"
              loading={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {t('plugs.disconnect')}
            </Button>
          </>
        )}
      </div>
    </form>
  );
}

function DevicesList() {
  const { club, base } = useClub();
  const pcs = usePcs();
  const devices = useQuery({
    queryKey: clubKey(club.id, 'powerDevices'),
    queryFn: () => api<SmartPlugDevice[]>(base + '/power-integration/devices'),
  });
  const bind = useClubMutation<{ pcId: string; deviceId: string | null; switchCode?: string }>(
    (v) => ({
      path: `/pcs/${v.pcId}/plug`,
      method: 'PUT',
      body: { deviceId: v.deviceId, ...(v.switchCode && { switchCode: v.switchCode }) },
    }),
    { invalidate: ['powerDevices', 'pcs'], success: t('common.saved') },
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">{t('plugs.devices')}</span>
        <Button
          size="sm"
          variant="outline"
          loading={devices.isFetching}
          onClick={() => void devices.refetch()}
        >
          <RefreshCw className="h-4 w-4" />
          {t('programs.refresh')}
        </Button>
      </div>
      {devices.isError && <ErrorBox error={devices.error} />}
      {devices.data?.length === 0 && <Empty>{t('plugs.noDevices')}</Empty>}
      {devices.data && devices.data.length > 0 && (
        <ul className="divide-border divide-y rounded-md border text-sm">
          {devices.data.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 font-medium">
                  {d.name}
                  <Badge tone={d.online ? 'green' : 'neutral'}>
                    {d.online ? t('plugs.online') : t('plugs.offline')}
                  </Badge>
                </div>
                <div className="text-muted-foreground font-mono text-xs">{d.id}</div>
              </div>
              <Select
                className="w-40"
                value={d.pcId ?? ''}
                disabled={bind.isPending}
                onChange={(e) => {
                  const pcId = e.target.value;
                  if (pcId) {
                    bind.mutate({ pcId, deviceId: d.id, switchCode: d.switchCodes[0] });
                  } else if (d.pcId) {
                    bind.mutate({ pcId: d.pcId, deviceId: null });
                  }
                }}
              >
                <option value="">{t('plugs.noPc')}</option>
                {pcs.data?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {t('pc.title', { n: p.number })}
                    {p.plugDeviceId && p.plugDeviceId !== d.id ? ' *' : ''}
                  </option>
                ))}
              </Select>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
