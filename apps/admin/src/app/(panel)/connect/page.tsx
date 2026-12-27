'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Cable,
  CheckCheck,
  ChevronRight,
  Copy,
  Cpu,
  Download,
  FileDown,
  KeyRound,
  Loader2,
  MonitorUp,
  Radar,
  ScanSearch,
  TriangleAlert,
  Wifi,
  X,
} from 'lucide-react';
import { AGENT_CONNECTOR_FILE_NAME, AGENT_CONNECTOR_MAGIC } from '@clubpass/shared';
import { useClub } from '@/lib/club';
import { formatDateTime } from '@/lib/money';
import {
  useAgentDownload,
  useClubMutation,
  useEnrollTokens,
  useEnrollments,
  useLanDevices,
  usePcs,
  useZones,
} from '@/lib/queries';
import { useAgentServerUrl } from '@/lib/local-server';
import type {
  DeviceHardware,
  Enrollment,
  LanDevice,
  NetConnectionType,
  Pc,
  Zone,
} from '@/lib/types';
import { useToast } from '@/components/toast';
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

function speedText(mbps: number | null | undefined): string | null {
  if (!mbps) return null;
  return mbps >= 1000
    ? t('connect.gbps', { n: Math.round(mbps / 100) / 10 })
    : t('connect.mbps', { n: mbps });
}

function hardwareText(h: DeviceHardware | null | undefined): string {
  if (!h) return '';
  return [
    h.cpu,
    h.gpu,
    h.ramGb !== undefined ? t('connect.ram', { n: Math.round(h.ramGb) }) : null,
    h.diskGb !== undefined ? t('connect.disk', { n: Math.round(h.diskGb) }) : null,
    h.osVersion,
  ]
    .filter(Boolean)
    .join(' · ');
}

function ConnIcon({ type }: { type: NetConnectionType | null }) {
  const Icon = type === 'WIFI' ? Wifi : Cable;
  return <Icon className="h-3.5 w-3.5" />;
}

function ConnBadge({ type, speed }: { type: NetConnectionType | null; speed?: number | null }) {
  const s = speedText(speed);
  return (
    <Badge
      tone={type === 'ETHERNET' ? 'green' : type === 'WIFI' ? 'amber' : 'neutral'}
      className="gap-1"
    >
      <ConnIcon type={type} />
      {t(`connect.conn.${type ?? 'UNKNOWN'}`)}
      {s && <span className="opacity-75">· {s}</span>}
    </Badge>
  );
}

export default function ConnectPage() {
  const { isManager } = useClub();
  const serverUrl = useAgentServerUrl();
  if (!isManager) return <Empty>{t('common.empty')}</Empty>;
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('connect.title')}
        icon={MonitorUp}
        actions={
          <Badge className="font-mono" title={t('connect.server')}>
            {serverUrl}
          </Badge>
        }
      />
      <p className="text-muted-foreground -mt-3 max-w-3xl text-sm">{t('connect.intro')}</p>
      <DownloadCard />
      <PendingCard />
      <div className="grid gap-5 lg:grid-cols-2">
        <TokenCard />
        <ClaimCard />
      </div>
      <LanCard />
      <InventoryCard />
    </div>
  );
}

// --- Yangi kompyuterlar ---

function PendingCard() {
  const enrollments = useEnrollments();
  const zones = useZones();
  const pcs = usePcs();
  const [allZone, setAllZone] = useState('');
  const [confirmAll, setConfirmAll] = useState(false);
  const pending = (enrollments.data ?? []).filter((e) => e.status === 'PENDING');
  const decided = (enrollments.data ?? []).filter((e) => e.status !== 'PENDING');
  const zoneId = allZone || zones.data?.[0]?.id || '';
  const approveAll = useClubMutation<void, { approved: unknown[] }>(
    () => ({ path: '/enrollments/approve-all', body: { zoneId } }),
    {
      invalidate: ['enrollments', 'pcs'],
      success: (r) => t('connect.approvedAll', { n: r.approved.length }),
      onSuccess: () => setConfirmAll(false),
    },
  );
  const free = (pcs.data ?? []).filter((p) => !p.hasAgent);

  return (
    <Card>
      <CardHeader
        title={t('connect.pending.title')}
        icon={MonitorUp}
        tone="violet"
        action={
          pending.length > 1 && (
            <Button
              size="sm"
              onClick={() => setConfirmAll(true)}
              disabled={!zoneId}
              variant="green"
            >
              <CheckCheck className="h-4 w-4" />
              {t('connect.approveAll')} ({pending.length})
            </Button>
          )
        }
      >
        <p className="text-muted-foreground text-xs">{t('connect.pending.hint')}</p>
      </CardHeader>
      <div className="px-5 pb-4">
        {enrollments.isPending && <Spinner />}
        {enrollments.isError && <ErrorBox error={enrollments.error} />}
        {zones.data?.length === 0 && (
          <p className="text-warning-foreground mb-2 text-sm">{t('connect.noZones')}</p>
        )}
        {enrollments.data && pending.length === 0 && <Empty>{t('connect.pending.empty')}</Empty>}
        <ul className="divide-border divide-y">
          {pending.map((e) => (
            <PendingRow key={e.id} e={e} zones={zones.data ?? []} free={free} />
          ))}
          {decided.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-2 py-2 text-sm opacity-70">
              <span className="font-medium">{e.hostname}</span>
              <span className="text-muted-foreground font-mono text-xs">{e.macAddress}</span>
              <span className="flex-1" />
              <Badge tone={e.status === 'APPROVED' ? 'green' : 'red'}>
                {t(`connect.status.${e.status}`)}
              </Badge>
              <span className="text-muted-foreground text-xs">{formatDateTime(e.decidedAt)}</span>
            </li>
          ))}
        </ul>
      </div>
      <Dialog
        open={confirmAll}
        onClose={() => setConfirmAll(false)}
        title={t('connect.approveAll')}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirmAll(false)}>
              {t('common.cancel')}
            </Button>
            <Button loading={approveAll.isPending} onClick={() => approveAll.mutate()}>
              {t('connect.approve')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label={t('connect.zone')}>
            <Select value={zoneId} onChange={(ev) => setAllZone(ev.target.value)}>
              {zones.data?.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </Select>
          </Field>
          <p className="text-sm">
            {t('connect.approveAllConfirm', {
              n: pending.length,
              zone: zones.data?.find((z) => z.id === zoneId)?.name ?? '',
            })}
          </p>
        </div>
      </Dialog>
    </Card>
  );
}

function PendingRow({ e, zones, free }: { e: Enrollment; zones: Zone[]; free: Pc[] }) {
  const [zoneId, setZoneId] = useState(zones[0]?.id ?? '');
  const [pcId, setPcId] = useState('');
  const [number, setNumber] = useState('');
  const zone = zoneId || zones[0]?.id || '';
  const n = Number(number);
  const numberOk = number.trim() === '' || (Number.isInteger(n) && n >= 1 && n <= 9999);
  const approve = useClubMutation<void, { pcId: string; number: number }>(
    () => ({
      path: `/enrollments/${e.id}/approve`,
      body: {
        zoneId: zone,
        ...(pcId ? { pcId } : number.trim() ? { number: n } : {}),
      },
    }),
    { invalidate: ['enrollments', 'pcs'], success: (r) => t('connect.approved', { n: r.number }) },
  );
  const reject = useClubMutation<void>(() => ({ path: `/enrollments/${e.id}/reject` }), {
    invalidate: ['enrollments'],
    success: t('connect.rejected'),
  });
  const hw = hardwareText(e.hardware);

  return (
    <li className="flex flex-col gap-2 py-3 lg:flex-row lg:items-center">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">{e.hostname}</span>
          <ConnBadge type={e.connectionType} speed={e.linkSpeedMbps} />
          {e.network && (
            <Badge tone={e.network === 'OTHER' ? 'amber' : 'blue'}>
              {t(`connect.net.${e.network}`)}
            </Badge>
          )}
        </div>
        <div className="text-muted-foreground mt-1 flex flex-wrap gap-x-3 font-mono text-xs">
          {e.macAddress && <span>{e.macAddress}</span>}
          {e.localIp && <span>{e.localIp}</span>}
          {e.publicIp && <span>↗ {e.publicIp}</span>}
        </div>
        {hw && (
          <div className="text-muted-foreground mt-0.5 flex items-center gap-1 text-xs">
            <Cpu className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{hw}</span>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          className="h-8 w-36 text-xs"
          value={zone}
          onChange={(ev) => setZoneId(ev.target.value)}
          aria-label={t('connect.zone')}
        >
          {zones.map((z) => (
            <option key={z.id} value={z.id}>
              {z.name}
            </option>
          ))}
        </Select>
        {free.length > 0 && (
          <Select
            className="h-8 w-40 text-xs"
            value={pcId}
            onChange={(ev) => setPcId(ev.target.value)}
            aria-label={t('connect.bindTo')}
          >
            <option value="">{t('connect.bindNew')}</option>
            {free.map((p) => (
              <option key={p.id} value={p.id}>
                PC #{p.number}
              </option>
            ))}
          </Select>
        )}
        {!pcId && (
          <Input
            className="h-8 w-20 text-xs"
            inputMode="numeric"
            placeholder={'# ' + t('connect.numberAuto')}
            aria-label={t('connect.number')}
            value={number}
            onChange={(ev) => setNumber(ev.target.value.replace(/\D/g, ''))}
          />
        )}
        <Button
          size="sm"
          disabled={!zone || !numberOk}
          loading={approve.isPending}
          onClick={() => approve.mutate()}
        >
          {t('connect.approve')}
        </Button>
        <Button
          size="icon"
          variant="red"
          aria-label={t('connect.reject')}
          title={t('connect.reject')}
          loading={reject.isPending}
          onClick={() => reject.mutate()}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
    </li>
  );
}

// --- Agentni yuklab olish va yo'riqnomalar ---

function DownloadCard() {
  const info = useAgentDownload();
  const mb = info.data?.sizeBytes ? Math.round(info.data.sizeBytes / 1024 / 1024) : null;
  return (
    <Card>
      <CardHeader
        title={t('connect.dl.title')}
        icon={Download}
        tone="primary"
        action={
          info.data?.available ? (
            <a
              href="/api/app/agent/download"
              download={info.data.fileName}
              className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-9 shrink-0 items-center gap-2 rounded-lg px-4 text-sm font-semibold whitespace-nowrap"
            >
              <Download className="h-4 w-4" />
              {t('connect.dl.button')}
              {mb !== null && (
                <span className="opacity-75">· {t('connect.dl.size', { n: mb })}</span>
              )}
            </a>
          ) : null
        }
      >
        <p className="text-muted-foreground max-w-3xl text-xs">{t('connect.dl.hint')}</p>
      </CardHeader>
      {info.data && !info.data.available && (
        <div className="border-warning/40 bg-warning/5 mx-5 mb-4 rounded-lg border p-3 text-sm">
          <p className="font-medium">{t('connect.dl.missing')}</p>
          <p className="text-muted-foreground mt-1 text-xs">{t('connect.dl.missingHint')}</p>
        </div>
      )}
      {info.isError && (
        <div className="px-5 pb-4">
          <ErrorBox error={info.error} />
        </div>
      )}
    </Card>
  );
}

function CopyCode({ text }: { text: string }) {
  const toast = useToast();
  return (
    <div className="flex items-start gap-2">
      <code className="bg-muted flex-1 rounded-md p-2 font-mono text-[11px] break-all whitespace-pre-wrap select-all">
        {text}
      </code>
      <Button
        size="icon"
        variant="sky"
        aria-label={t('connect.m1.copy')}
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => toast(t('connect.m1.copied')));
        }}
      >
        <Copy className="h-4 w-4" />
      </Button>
    </div>
  );
}

type HowToSection = { label: TextKey; body: TextKey; extra?: ReactNode };

/** Yig'iladigan yo'riqnoma: har bo'lim — qatorlar (\n) raqamlangan ro'yxat */
function HowTo({ sections }: { sections: HowToSection[] }) {
  return (
    <details className="group border-border border-t">
      <summary className="text-primary flex cursor-pointer list-none items-center gap-1.5 px-5 py-3 text-sm font-semibold select-none [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" />
        {t('connect.howto')}
      </summary>
      <div className="flex flex-col gap-4 px-5 pb-5">
        {sections.map((sec) => (
          <section key={sec.body}>
            <h4 className="text-muted-foreground mb-1.5 text-xs font-semibold tracking-wide uppercase">
              {t(sec.label)}
            </h4>
            <ol className="marker:text-muted-foreground list-decimal space-y-1.5 pl-5 text-sm">
              {t(sec.body)
                .split('\n')
                .map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
            </ol>
            {sec.extra && <div className="mt-2">{sec.extra}</div>}
          </section>
        ))}
      </div>
    </details>
  );
}

// --- 1-usul: ulash fayli ---

function cmdFile(serverUrl: string, token: string, clubName: string): string {
  return [
    '@echo off',
    ':: ClubPass: "' + clubName.replace(/[%"]/g, '') + '" klubiga kompyuterni ulash.',
    ":: Agent papkasiga (install.ps1 yoniga) qo'ying va administrator sifatida ishga tushiring.",
    'cd /d "%~dp0"',
    'powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -Server ' +
      serverUrl +
      ' -EnrollToken ' +
      token,
    'pause',
    '',
  ].join('\r\n');
}

/**
 * Logoli ulash exe'si: serverdagi shablon + oxiriga `server\ntoken`, uzunlik (4 bayt LE) va belgi.
 * Token serverga qayta yuborilmaydi — fayl brauzerda yig'iladi.
 */
async function connectorFile(serverUrl: string, token: string): Promise<Blob> {
  const res = await fetch('/api/app/agent/connector', { cache: 'no-store' });
  if (!res.ok) throw new Error(String(res.status));
  const exe = await res.arrayBuffer();
  const cfg = new TextEncoder().encode(serverUrl + '\n' + token);
  const len = new Uint8Array(4);
  new DataView(len.buffer).setInt32(0, cfg.length, true);
  return new Blob([exe, cfg, len, new TextEncoder().encode(AGENT_CONNECTOR_MAGIC)], {
    type: 'application/octet-stream',
  });
}

function download(name: string, data: string | Blob) {
  const blob =
    typeof data === 'string' ? new Blob([data], { type: 'application/octet-stream' }) : data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function TokenCard() {
  const serverUrl = useAgentServerUrl();
  const { club } = useClub();
  const toast = useToast();
  const agent = useAgentDownload();
  const useExe = agent.data?.connectorAvailable === true;
  const [downloading, setDownloading] = useState(false);
  const tokens = useEnrollTokens();
  const [hours, setHours] = useState(24);
  const [created, setCreated] = useState<{ token: string; expiresAt: string } | null>(null);
  const create = useClubMutation<void, { token: string; expiresAt: string }>(
    () => ({ path: '/enroll-tokens', body: { hours } }),
    { invalidate: ['enrollTokens'], onSuccess: (r) => setCreated(r) },
  );
  const revoke = useClubMutation<string>(
    (id) => ({ path: `/enroll-tokens/${id}`, method: 'DELETE' }),
    {
      invalidate: ['enrollTokens'],
      success: t('connect.m1.revoked'),
    },
  );
  const command = created
    ? `.\\install.ps1 -Server ${serverUrl} -EnrollToken ${created.token}`
    : '';

  return (
    <Card>
      <CardHeader title={t('connect.m1.title')} icon={FileDown} tone="success">
        <p className="text-muted-foreground text-xs">{t('connect.m1.hint')}</p>
      </CardHeader>
      <div className="flex flex-col gap-3 px-5 pb-4">
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t('connect.m1.hours')}>
            <Select value={hours} onChange={(ev) => setHours(Number(ev.target.value))}>
              <option value={24}>{t('connect.m1.h24')}</option>
              <option value={72}>{t('connect.m1.h72')}</option>
              <option value={168}>{t('connect.m1.h168')}</option>
            </Select>
          </Field>
          <Button loading={create.isPending} onClick={() => create.mutate()} variant="violet">
            <KeyRound className="h-4 w-4" />
            {t('connect.m1.create')}
          </Button>
        </div>

        {created && (
          <div className="border-success/40 bg-success/5 flex flex-col gap-2 rounded-lg border p-3">
            <p className="text-sm">{t('connect.m1.ready')}</p>
            <Button
              variant="sky"
              loading={downloading}
              onClick={async () => {
                if (!useExe) {
                  download('ClubPass-ulash.cmd', cmdFile(serverUrl, created.token, club.name));
                  return;
                }
                setDownloading(true);
                try {
                  download(AGENT_CONNECTOR_FILE_NAME, await connectorFile(serverUrl, created.token));
                } catch {
                  toast(t('connect.m1.exeFailed'), 'error');
                  download('ClubPass-ulash.cmd', cmdFile(serverUrl, created.token, club.name));
                } finally {
                  setDownloading(false);
                }
              }}
            >
              <FileDown className="h-4 w-4" />
              {t(useExe ? 'connect.m1.downloadExe' : 'connect.m1.download')}
            </Button>
            <p className="text-muted-foreground text-xs">{t('connect.m1.command')}</p>
            <CopyCode text={command} />
          </div>
        )}

        {(tokens.data?.length ?? 0) > 0 && (
          <div>
            <div className="text-muted-foreground mb-1 text-xs font-semibold uppercase">
              {t('connect.m1.active')}
            </div>
            <ul className="divide-border divide-y text-sm">
              {tokens.data!.map((tk) => (
                <li key={tk.id} className="flex items-center gap-2 py-1.5">
                  <span className="font-mono text-xs">{tk.tokenPrefix}…</span>
                  <span className="text-muted-foreground flex-1 text-xs">
                    {t('connect.m1.until', { at: formatDateTime(tk.expiresAt) })} ·{' '}
                    {t('connect.m1.used', { n: tk.usedCount })}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={revoke.isPending && revoke.variables === tk.id}
                    onClick={() => {
                      if (window.confirm(t('connect.m1.revokeConfirm'))) revoke.mutate(tk.id);
                    }}
                  >
                    {t('connect.m1.revoke')}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <HowTo
        sections={[
          { label: 'connect.howto.admin', body: 'connect.m1.steps.admin' },
          { label: 'connect.howto.pc', body: 'connect.m1.steps.pc' },
          { label: 'connect.howto.result', body: 'connect.m1.steps.result' },
        ]}
      />
    </Card>
  );
}

// --- 2-usul: ekrandagi kod ---

const claimCommand = (serverUrl: string) =>
  'cd $HOME\\Downloads\\ClubPassAgent-win-x64\n' +
  'Get-ChildItem | Unblock-File\n' +
  'powershell -ExecutionPolicy Bypass -File .\\install.ps1 -Server ' +
  serverUrl;

function ClaimCard() {
  const serverUrl = useAgentServerUrl();
  const [code, setCode] = useState('');
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const claim = useClubMutation<void, Enrollment>(
    () => ({ path: '/enrollments/claim', body: { code: clean } }),
    {
      invalidate: ['enrollments'],
      success: (r) => t('connect.m2.done', { name: r.hostname }),
      onSuccess: () => setCode(''),
    },
  );
  return (
    <Card>
      <CardHeader title={t('connect.m2.title')} icon={KeyRound} tone="warning">
        <p className="text-muted-foreground text-xs">{t('connect.m2.hint')}</p>
      </CardHeader>
      <form
        className="flex flex-wrap items-end gap-2 px-5 pb-4"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (clean.length === 8) claim.mutate();
        }}
      >
        <Field label={t('connect.m2.code')}>
          <Input
            className="w-52 font-mono text-lg tracking-[0.25em] uppercase"
            maxLength={9}
            autoComplete="off"
            placeholder="ABCD2345"
            value={code}
            onChange={(ev) => setCode(ev.target.value)}
          />
        </Field>
        <Button type="submit" disabled={clean.length !== 8} loading={claim.isPending}>
          {t('connect.m2.submit')}
        </Button>
      </form>
      <HowTo
        sections={[
          {
            label: 'connect.howto.pc',
            body: 'connect.m2.steps.pc',
            extra: (
              <>
                <p className="text-muted-foreground mb-1 text-xs">{t('connect.howto.command')}</p>
                <CopyCode text={claimCommand(serverUrl)} />
              </>
            ),
          },
          { label: 'connect.howto.admin', body: 'connect.m2.steps.admin' },
          { label: 'connect.howto.result', body: 'connect.m2.steps.result' },
        ]}
      />
    </Card>
  );
}

// --- 3-usul: LAN skaneri ---

const kindTone: Record<LanDevice['kind'], 'green' | 'blue' | 'amber'> = {
  PC: 'green',
  ENROLLMENT: 'blue',
  UNKNOWN: 'amber',
};

function LanCard() {
  const devices = useLanDevices();
  const [scan, setScan] = useState<{ n: number; since: number } | null>(null);
  const [onlyUnknown, setOnlyUnknown] = useState(false);
  const start = useClubMutation<void, { relayPcNumber: number }>(() => ({ path: '/lan/scan' }), {
    onSuccess: (r) => setScan({ n: r.relayPcNumber, since: Date.now() }),
  });
  const clear = useClubMutation<void>(() => ({ path: '/lan/devices', method: 'DELETE' }), {
    invalidate: ['lan'],
  });
  // Natija WS (`lan.updated`) bilan keladi; 40 s ichida kelmasa — kutish to'xtaydi
  useEffect(() => {
    if (!scan) return;
    const timer = setTimeout(() => setScan(null), 40_000);
    return () => clearTimeout(timer);
  }, [scan]);
  const scanning = scan && devices.dataUpdatedAt <= scan.since ? scan : null;
  const list = useMemo(
    () => (devices.data ?? []).filter((d) => !onlyUnknown || d.kind === 'UNKNOWN'),
    [devices.data, onlyUnknown],
  );

  return (
    <Card>
      <CardHeader
        title={t('connect.m3.title')}
        icon={Radar}
        tone="sky"
        action={
          <div className="flex items-center gap-2">
            {(devices.data?.length ?? 0) > 0 && (
              <Button
                size="sm"
                variant="ghost"
                loading={clear.isPending}
                onClick={() => clear.mutate()}
              >
                {t('connect.m3.clear')}
              </Button>
            )}
            <Button
              size="sm"
              loading={start.isPending || !!scanning}
              onClick={() => start.mutate()}
              variant="sky"
            >
              <ScanSearch className="h-4 w-4" />
              {t('connect.m3.scan')}
            </Button>
          </div>
        }
      >
        <p className="text-muted-foreground text-xs">{t('connect.m3.hint')}</p>
      </CardHeader>
      <div className="px-5 pb-4">
        {scanning && (
          <div className="text-primary mb-2 flex items-center gap-2 text-sm">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t('connect.m3.scanning', { n: scanning.n })}
          </div>
        )}
        {devices.isError && <ErrorBox error={devices.error} />}
        {devices.data?.length === 0 && !scanning && <Empty>{t('connect.m3.empty')}</Empty>}
        {(devices.data?.length ?? 0) > 0 && (
          <>
            <div className="mb-2 flex items-center gap-2 text-sm">
              <Switch
                checked={onlyUnknown}
                onChange={setOnlyUnknown}
                label={t('connect.m3.onlyUnknown')}
              />
              <span>{t('connect.m3.onlyUnknown')}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <tbody className="divide-border divide-y">
                  {list.map((d) => (
                    <tr key={d.id}>
                      <td className="py-1.5 pr-3 font-mono text-xs">{d.ip}</td>
                      <td className="text-muted-foreground py-1.5 pr-3 font-mono text-xs">
                        {d.mac}
                      </td>
                      <td className="py-1.5 pr-3">{d.hostname ?? '—'}</td>
                      <td className="py-1.5 text-right">
                        <Badge tone={kindTone[d.kind]}>
                          {t(`connect.m3.kind.${d.kind}`, { n: d.pcNumber ?? '' })}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      <HowTo
        sections={[
          { label: 'connect.howto.admin', body: 'connect.m3.steps.admin' },
          { label: 'connect.howto.result', body: 'connect.m3.steps.result' },
        ]}
      />
    </Card>
  );
}

// --- Inventar ---

function InventoryCard() {
  const pcs = usePcs();
  const ack = useClubMutation<string>((id) => ({ path: `/pcs/${id}/hardware-ack` }), {
    invalidate: ['pcs'],
  });
  return (
    <Card>
      <CardHeader title={t('connect.inv.title')} icon={Cpu} tone="violet">
        <p className="text-muted-foreground text-xs">{t('connect.inv.hint')}</p>
      </CardHeader>
      <div className="px-5 pb-4">
        {pcs.isPending && <Spinner />}
        {pcs.data?.length === 0 && <Empty>{t('common.empty')}</Empty>}
        <ul className="divide-border divide-y">
          {pcs.data?.map((pc) => {
            const hw = hardwareText(pc.hardware);
            return (
              <li
                key={pc.id}
                className="flex flex-col gap-1 py-2 text-sm sm:flex-row sm:items-center sm:gap-3"
              >
                <span className="w-14 shrink-0 font-semibold">#{pc.number}</span>
                <div className="min-w-0 flex-1">
                  {pc.hostname ? (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{pc.hostname}</span>
                        <ConnBadge type={pc.connectionType} speed={pc.linkSpeedMbps} />
                        {pc.agentVersion && (
                          <span className="text-muted-foreground text-xs">v{pc.agentVersion}</span>
                        )}
                      </div>
                      <div className="text-muted-foreground flex flex-wrap gap-x-3 font-mono text-xs">
                        {pc.macAddress && <span>{pc.macAddress}</span>}
                        {pc.localIp && <span>{pc.localIp}</span>}
                      </div>
                      {hw && <div className="text-muted-foreground truncate text-xs">{hw}</div>}
                    </>
                  ) : (
                    <span className="text-muted-foreground text-xs">{t('connect.inv.noInfo')}</span>
                  )}
                </div>
                {pc.hardwareChangedAt && (
                  <div className="flex items-center gap-2">
                    <Badge tone="red" className="gap-1">
                      <TriangleAlert className="h-3.5 w-3.5" />
                      {t('connect.inv.changed')} · {formatDateTime(pc.hardwareChangedAt)}
                    </Badge>
                    <Button
                      size="sm"
                      variant="outline"
                      loading={ack.isPending && ack.variables === pc.id}
                      onClick={() => ack.mutate(pc.id)}
                    >
                      {t('connect.inv.ack')}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </Card>
  );
}
