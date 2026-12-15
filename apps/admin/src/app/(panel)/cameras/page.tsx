'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  Cctv,
  Columns2,
  Columns3,
  Pencil,
  Plus,
  Radar,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  CAMERA_BRANDS,
  type CameraBrand,
  type CameraErrorCode,
  type CameraProbeResult,
  type CameraView,
  type DiscoveredCamera,
} from '@clubpass/shared';
import { api } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { useClubMutation, usePcs } from '@/lib/queries';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import { CameraPlayer, cameraErrorText } from '@/components/camera-player';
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
  Switch,
} from '@/components/ui';

export interface CameraLiveStatus {
  state: string;
  error: CameraErrorCode | null;
  message: string | null;
  at: number;
}

const COLS_KEY = 'clubpass.cameras.cols';
const COLS = { 1: 'grid-cols-1', 2: 'md:grid-cols-2', 3: 'md:grid-cols-2 xl:grid-cols-3' } as const;
type Cols = keyof typeof COLS;

function useCameraStatus() {
  const { club } = useClub();
  // WS `camera.status` shu keshni yangilaydi (lib/realtime.tsx)
  return useQuery<Record<string, CameraLiveStatus>>({
    queryKey: clubKey(club.id, 'cameraStatus'),
    queryFn: () => ({}),
    staleTime: Infinity,
    gcTime: Infinity,
  }).data;
}

/** Kameralar: klub kameralarini masofadan jonli ko'rish (klubdagi kompyuter orqali). */
export default function CamerasPage() {
  const { club, base, can } = useClub();
  const owner = can('OWNER');
  const [edit, setEdit] = useState<CameraView | 'new' | null>(null);
  const [cols, setCols] = useState<Cols>(() => {
    try {
      const v = Number(localStorage.getItem(COLS_KEY));
      return v === 1 || v === 2 || v === 3 ? v : 2;
    } catch {
      return 2;
    }
  });
  const pickCols = (c: Cols) => {
    setCols(c);
    try {
      localStorage.setItem(COLS_KEY, String(c));
    } catch {
      // ahamiyatsiz
    }
  };
  const list = useQuery({
    queryKey: clubKey(club.id, 'cameras'),
    queryFn: () => api<{ mediaEnabled: boolean; cameras: CameraView[] }>(base + '/cameras'),
  });
  const status = useCameraStatus();
  const cameras = list.data?.cameras ?? [];

  return (
    <>
      <PageHeader
        title={t('cameras.title')}
        icon={Cctv}
        actions={
          <>
            {cameras.length > 1 && (
              <div className="border-border flex rounded-lg border p-0.5">
                {([1, 2, 3] as const).map((c) => {
                  const Icon = c === 1 ? Square : c === 2 ? Columns2 : Columns3;
                  return (
                    <button
                      key={c}
                      type="button"
                      aria-label={t('cameras.cols', { n: c })}
                      onClick={() => pickCols(c)}
                      className={cn(
                        'rounded-md p-1.5',
                        cols === c ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
                      )}
                    >
                      <Icon className="h-4 w-4" />
                    </button>
                  );
                })}
              </div>
            )}
            {owner && (
              <Button onClick={() => setEdit('new')} variant="emerald">
                <Plus className="h-4 w-4" />
                {t('cameras.add')}
              </Button>
            )}
          </>
        }
      />
      <p className="text-muted-foreground -mt-4 mb-6 text-sm">{t('cameras.subtitle')}</p>
      {list.isPending && <Spinner />}
      {list.isError && <ErrorBox error={list.error} onRetry={() => void list.refetch()} />}
      {list.data && !list.data.mediaEnabled && (
        <Card className="border-warning/40 bg-warning/10 mb-4 p-4 text-sm">
          {t('cameras.mediaDisabled')}
        </Card>
      )}
      {list.data && cameras.length === 0 && (
        <Empty>
          <div className="flex flex-col items-center gap-3">
            <span>{t('cameras.empty')}</span>
            {owner && (
              <Button onClick={() => setEdit('new')} variant="emerald">
                <Plus className="h-4 w-4" />
                {t('cameras.add')}
              </Button>
            )}
          </div>
        </Empty>
      )}
      <div className={cn('grid gap-4', COLS[cols])}>
        {cameras.map((c) => (
          <Card key={c.id} className="flex flex-col gap-2 p-3">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-semibold">{c.name}</span>
                {!c.enabled && <Badge>{t('cameras.disabled')}</Badge>}
                {c.codec && <Badge tone="blue">{c.codec}</Badge>}
              </div>
              {owner && (
                <Button
                  size="icon"
                  variant="blue"
                  aria-label={t('common.edit')}
                  onClick={() => setEdit(c)}
                >
                  <Pencil className="h-4 w-4" />
                </Button>
              )}
            </div>
            {c.enabled && list.data?.mediaEnabled ? (
              <CameraPlayer camera={c} status={status?.[c.id]} />
            ) : (
              <div className="bg-muted text-muted-foreground grid aspect-video place-items-center rounded-lg text-sm">
                {c.enabled ? t('cameras.mediaOff') : t('cameras.disabled')}
              </div>
            )}
          </Card>
        ))}
      </div>
      {edit && <CameraDialog camera={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function ProbeResult({ r }: { r: CameraProbeResult }) {
  return r.ok ? (
    <div className="bg-success/10 text-success flex items-start gap-2 rounded-lg p-3 text-sm">
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
      <span>
        {t('cameras.probeOk', { codec: r.codec ?? '?', n: r.relayPcNumber ?? '?' })}
        {r.path && <span className="block font-mono text-xs opacity-80">{r.path}</span>}
        {r.codec && r.codec !== 'H264' && (
          <span className="text-muted-foreground block text-xs">{t('cameras.transcodeHint')}</span>
        )}
      </span>
    </div>
  ) : (
    <div className="bg-danger/10 text-danger flex items-start gap-2 rounded-lg p-3 text-sm">
      <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>
        {cameraErrorText(r.error ?? 'ERROR', r.message)}
        {r.message && r.message !== cameraErrorText(r.error ?? 'ERROR', r.message) && (
          <span className="block text-xs opacity-80">{r.message}</span>
        )}
      </span>
    </div>
  );
}

function CameraDialog({ camera, onClose }: { camera: CameraView | null; onClose: () => void }) {
  const { base } = useClub();
  const pcs = usePcs();
  const [name, setName] = useState(camera?.name ?? '');
  const [brand, setBrand] = useState<CameraBrand>(camera?.brand ?? 'HIKVISION');
  const [host, setHost] = useState(camera?.host ?? '');
  const [port, setPort] = useState(String(camera?.port ?? 554));
  const [channel, setChannel] = useState(String(camera?.channel ?? 1));
  const [path, setPath] = useState(camera?.path ?? '');
  const [username, setUsername] = useState(camera?.username ?? 'admin');
  const [password, setPassword] = useState('');
  const [relayPcId, setRelayPcId] = useState(camera?.relayPcId ?? '');
  const [enabled, setEnabled] = useState(camera?.enabled ?? true);
  const [probe, setProbe] = useState<CameraProbeResult | null>(null);
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [found, setFound] = useState<DiscoveredCamera[] | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const portN = Number(port);
  const channelN = Number(channel);
  const hostOk = /^[A-Za-z0-9.-]+$/.test(host.trim());
  const pathOk = !path.trim() || /^\/\S*$/.test(path.trim());
  const valid =
    name.trim().length > 0 &&
    hostOk &&
    pathOk &&
    Number.isInteger(portN) &&
    portN >= 1 &&
    portN <= 65535 &&
    Number.isInteger(channelN) &&
    channelN >= 1 &&
    channelN <= 64;

  // Parol: yangi kiritilmasa saqlangani o'zgarmaydi (undefined)
  const pw = password !== '' ? password : camera?.hasPassword ? undefined : null;
  const target = {
    host: host.trim(),
    port: portN,
    brand,
    channel: channelN,
    path: path.trim() || null,
    username: username.trim() || null,
    password: pw,
    relayPcId: relayPcId || null,
  };

  const runProbe = async () => {
    setProbing(true);
    setProbe(null);
    setProbeError(null);
    try {
      const r = await api<CameraProbeResult>(base + '/cameras/probe', {
        method: 'POST',
        body: { ...target, ...(camera && { cameraId: camera.id }) },
      });
      setProbe(r);
      if (r.ok && r.path && !path.trim()) setPath(r.path);
    } catch (e) {
      setProbeError(e instanceof Error ? e.message : String(e));
    } finally {
      setProbing(false);
    }
  };

  const discover = async () => {
    setDiscovering(true);
    setProbeError(null);
    try {
      const r = await api<{ devices: DiscoveredCamera[] }>(base + '/cameras/discover', {
        method: 'POST',
      });
      setFound(r.devices);
    } catch (e) {
      setProbeError(e instanceof Error ? e.message : String(e));
    } finally {
      setDiscovering(false);
    }
  };

  const save = useClubMutation<void>(
    () => {
      const body = { name: name.trim(), enabled, ...target };
      return camera
        ? { path: `/cameras/${camera.id}`, method: 'PATCH', body }
        : { path: '/cameras', body };
    },
    { invalidate: ['cameras'], success: t('common.saved'), onSuccess: onClose },
  );
  const del = useClubMutation<void>(() => ({ path: `/cameras/${camera!.id}`, method: 'DELETE' }), {
    invalidate: ['cameras'],
    success: t('common.saved'),
    onSuccess: onClose,
  });

  return (
    <Dialog
      open
      onClose={onClose}
      className="max-w-xl"
      title={camera ? t('cameras.edit') : t('cameras.add')}
      footer={
        <>
          {camera && (
            <Button variant="red" className="mr-auto" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="h-4 w-4" />
              {t('common.delete')}
            </Button>
          )}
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
        {!camera && (
          <div className="flex flex-col gap-2">
            <Button variant="outline" loading={discovering} onClick={() => void discover()}>
              <Radar className="h-4 w-4" />
              {t('cameras.discover')}
            </Button>
            {found && found.length === 0 && (
              <p className="text-muted-foreground text-xs">{t('cameras.discoverEmpty')}</p>
            )}
            {found && found.length > 0 && (
              <div className="border-border max-h-40 overflow-y-auto rounded-lg border">
                {found.map((d) => (
                  <button
                    key={d.ip}
                    type="button"
                    onClick={() => {
                      setHost(d.ip);
                      setPort('554');
                      if (!name.trim()) setName(d.name || t('cameras.defaultName', { ip: d.ip }));
                      const n = (d.name ?? '').toUpperCase();
                      const b = CAMERA_BRANDS.find((x) => x !== 'OTHER' && n.includes(x));
                      if (b) setBrand(b);
                      setProbe(null);
                    }}
                    className={cn(
                      'hover:bg-muted flex w-full items-center justify-between px-3 py-2 text-left text-sm',
                      host === d.ip && 'bg-primary/10',
                    )}
                  >
                    <span className="font-mono">{d.ip}</span>
                    <span className="text-muted-foreground truncate pl-3 text-xs">
                      {[d.name, d.hardware].filter(Boolean).join(' · ') || 'RTSP'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <Field label={t('cameras.name')}>
          <Input
            value={name}
            maxLength={60}
            placeholder={t('cameras.namePlaceholder')}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t('cameras.brand')} className="col-span-2">
            <Select
              value={brand}
              onChange={(e) => {
                setBrand(e.target.value as CameraBrand);
                setProbe(null);
              }}
            >
              {CAMERA_BRANDS.map((b) => (
                <option key={b} value={b}>
                  {b === 'OTHER' ? t('cameras.brandOther') : b}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('cameras.channel')} hint={t('cameras.channelHint')}>
            <Input
              type="number"
              min={1}
              max={64}
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
            />
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field
            label={t('cameras.host')}
            className="col-span-2"
            error={host && !hostOk ? t('cameras.hostInvalid') : null}
          >
            <Input
              value={host}
              placeholder="192.168.1.64"
              onChange={(e) => {
                setHost(e.target.value);
                setProbe(null);
              }}
            />
          </Field>
          <Field label={t('cameras.port')}>
            <Input type="number" value={port} onChange={(e) => setPort(e.target.value)} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('cameras.username')}>
            <Input
              value={username}
              autoComplete="off"
              onChange={(e) => setUsername(e.target.value)}
            />
          </Field>
          <Field label={t('cameras.password')}>
            <Input
              type="password"
              value={password}
              autoComplete="new-password"
              placeholder={camera?.hasPassword ? t('cameras.passwordKeep') : ''}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        </div>
        <Field
          label={t('cameras.path')}
          hint={t('cameras.pathHint')}
          error={!pathOk ? t('cameras.pathInvalid') : null}
        >
          <Input
            value={path}
            placeholder={t('cameras.pathAuto')}
            className="font-mono"
            onChange={(e) => setPath(e.target.value)}
          />
        </Field>
        <Field label={t('cameras.relay')} hint={t('cameras.relayHint')}>
          <Select value={relayPcId} onChange={(e) => setRelayPcId(e.target.value)}>
            <option value="">{t('cameras.relayAuto')}</option>
            {pcs.data?.map((p) => (
              <option key={p.id} value={p.id}>
                PC #{p.number}
                {p.status === 'OFFLINE' ? ' — ' + t('cameras.offline') : ''}
              </option>
            ))}
          </Select>
        </Field>
        <div className="flex items-center gap-3 text-sm">
          <Switch checked={enabled} onChange={setEnabled} label={t('cameras.enabled')} />
          {t('cameras.enabled')}
        </div>
        <Button
          variant="blue"
          disabled={!hostOk || !host.trim()}
          loading={probing}
          onClick={() => void runProbe()}
        >
          {t('cameras.probe')}
        </Button>
        {probing && <p className="text-muted-foreground text-xs">{t('cameras.probing')}</p>}
        {probe && <ProbeResult r={probe} />}
        {probeError && (
          <div className="bg-danger/10 text-danger rounded-lg p-3 text-sm">{probeError}</div>
        )}
        <p className="text-muted-foreground text-xs">{t('cameras.privacy')}</p>
      </div>
      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={t('common.delete')}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" loading={del.isPending} onClick={() => del.mutate()}>
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className="text-sm">{camera && t('cameras.deleteConfirm', { name: camera.name })}</p>
      </Dialog>
    </Dialog>
  );
}
