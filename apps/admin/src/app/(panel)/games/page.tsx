'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUp,
  File,
  Folder,
  FolderOpen,
  Gamepad2,
  HardDrive,
  ImagePlus,
  Pencil,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import { api, errorText } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { useToast } from '@/components/toast';
import { useClubMutation, useGames, usePcs } from '@/lib/queries';
import type { Game } from '@/lib/types';
import { assetSrc } from '@/lib/assets';
import { t } from '@/i18n';
import {
  GAME_ICON_TINY_PX,
  MAX_GAME_ICON_UPLOAD_BYTES,
  fixLaunchArgs,
  isGamePath,
  suggestGameGroup,
  type PcFileEntry,
  type PcFileListResultPayload,
} from '@clubpass/shared';

/** Agent topgan o'rnatilgan o'yin (shared: ScannedGame) */
type ScannedGame = { name: string; exePath: string; source?: string | null; args?: string | null };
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
  Spinner,
  Switch,
} from '@/components/ui';

export default function GamesPage() {
  const { isManager } = useClub();
  const games = useGames();
  const [edit, setEdit] = useState<Game | 'new' | null>(null);
  const [scan, setScan] = useState(false);
  const toggle = useClubMutation<Game>(
    (g) => ({ path: `/games/${g.id}`, method: 'PATCH', body: { isActive: !g.isActive } }),
    { invalidate: ['games'] },
  );
  const qc = useQueryClient();
  const { club } = useClub();
  // Rasmlar serverda fonda qo'yiladi — ro'yxatni bir necha marta yangilaymiz
  // Rasmlar agenti: rasmsizlarga muqova, avtomatik qo'yilgan past sifatlilarini yaxshilash
  const autoIcons = useClubMutation<void, { missing: number; checked: number }>(
    () => ({ path: '/games/icons/auto', body: {} }),
    {
      success: (r) =>
        r.checked > 0
          ? t('games.autoIconsStarted').replace('{n}', String(r.checked))
          : t('games.autoIconsNone'),
      onSuccess: () => {
        for (const ms of [2000, 6000, 15000, 40000, 90000]) {
          setTimeout(() => void qc.invalidateQueries({ queryKey: clubKey(club.id, 'games') }), ms);
        }
      },
    },
  );

  return (
    <>
      <PageHeader
        title={t('games.title')}
        icon={Gamepad2}
        actions={
          isManager && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                loading={autoIcons.isPending}
                onClick={() => autoIcons.mutate()}
              >
                <ImagePlus className="h-4 w-4" />
                {t('games.autoIcons')}
              </Button>
              <Button variant="sky" onClick={() => setScan(true)}>
                <RefreshCw className="h-4 w-4" />
                {t('games.scan')}
              </Button>
              <Button onClick={() => setEdit('new')} variant="emerald">
                <Plus className="h-4 w-4" />
                {t('games.add')}
              </Button>
            </div>
          )
        }
      />
      <p className="text-muted-foreground -mt-3 mb-4 text-sm">{t('games.hint')}</p>
      <Card className="overflow-x-auto">
        {games.isPending && <Spinner />}
        {games.isError && <ErrorBox error={games.error} onRetry={() => void games.refetch()} />}
        {games.data?.length === 0 && <Empty>{t('common.empty')}</Empty>}
        {games.data && games.data.length > 0 && (
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-muted-foreground border-border border-b text-left text-xs">
              <tr>
                <th className="px-4 py-2 font-medium">{t('common.name')}</th>
                <th className="px-4 py-2 font-medium">{t('games.group')}</th>
                <th className="px-4 py-2 font-medium">{t('games.exePath')}</th>
                <th className="px-4 py-2 text-right font-medium">{t('common.order')}</th>
                <th className="px-4 py-2 font-medium">{t('games.visible')}</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {games.data.map((g) => (
                <tr key={g.id} className={g.isActive ? '' : 'opacity-60'}>
                  <td className="px-4 py-2 font-medium">
                    <span className="flex items-center gap-2">
                      {assetSrc(g.iconUrl) && (
                        <img
                          src={assetSrc(g.iconUrl)!}
                          alt=""
                          className="h-6 w-6 rounded object-cover"
                        />
                      )}
                      {g.name}
                    </span>
                  </td>
                  <td className="px-4 py-2">
                    <Badge tone={g.groupName ? 'blue' : 'neutral'}>
                      {g.groupName ?? t('games.noGroup')}
                    </Badge>
                  </td>
                  <td className="text-muted-foreground px-4 py-2 font-mono text-xs">
                    {g.exePath}
                    {g.args && ' ' + g.args}
                  </td>
                  <td className="tabular px-4 py-2 text-right">{g.sortOrder}</td>
                  <td className="px-4 py-2">
                    <Switch
                      checked={g.isActive}
                      disabled={!isManager || toggle.isPending}
                      onChange={() => toggle.mutate(g)}
                      label={t('games.visible')}
                    />
                  </td>
                  <td className="px-4 py-2 text-right">
                    {isManager && (
                      <Button
                        size="icon"
                        variant="blue"
                        aria-label={t('common.edit')}
                        onClick={() => setEdit(g)}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {edit && (
        <GameDialog
          game={edit === 'new' ? null : edit}
          groups={[
            ...new Set((games.data ?? []).flatMap((g) => (g.groupName ? [g.groupName] : []))),
          ]}
          onClose={() => setEdit(null)}
        />
      )}
      {scan && <ScanDialog existing={games.data ?? []} onClose={() => setScan(false)} />}
    </>
  );
}

const EXE_OK = (p: string) => isGamePath(p);

/**
 * Katalogni kompyuter bilan yangilash: agent topgan yangi o'yinlar qo'shiladi (muqovasi bilan),
 * kompyuterda topilmagan o'yinlar katalogdan o'chiriladi. Admin ikkala ro'yxatni ham ko'rib chiqadi.
 */
function ScanDialog({ existing, onClose }: { existing: Game[]; onClose: () => void }) {
  const toast = useToast();
  const pcs = usePcs();
  const online = (pcs.data ?? []).filter((p) => p.status !== 'OFFLINE' && p.hasAgent);
  const [pcId, setPcId] = useState('');
  const selectedPc = pcId || online[0]?.id || '';
  const [found, setFound] = useState<ScannedGame[] | null>(null);
  const [picked, setPicked] = useState<Record<number, boolean>>({});
  const [drop, setDrop] = useState<Record<string, boolean>>({});
  const key = (s: string) => s.trim().toLowerCase();
  const existingNames = new Set(existing.map((g) => key(g.name)));
  const existingPaths = new Set(existing.map((g) => key(g.exePath)));
  const existingByName = new Map(existing.map((g) => [key(g.name), g]));

  // Skaner natijasi: katalogda yo'q yangilari, yo'li o'zgarganlari va topilmaganlari
  const fresh = (found ?? [])
    .map((g, i) => ({ g, i }))
    .filter(({ g }) => !existingNames.has(key(g.name)) && !existingPaths.has(key(g.exePath)));
  const updates = (found ?? [])
    .map((g, i) => ({ g, i }))
    .flatMap(({ g, i }) => {
      const same = existingByName.get(key(g.name));
      if (!same || !EXE_OK(g.exePath) || key(same.exePath) === key(g.exePath)) return [];
      if (existingPaths.has(key(g.exePath))) return [];
      return [{ game: same, exePath: g.exePath.trim(), i }];
    });
  const foundNames = new Set((found ?? []).map((g) => key(g.name)));
  const foundPaths = new Set((found ?? []).map((g) => key(g.exePath)));
  // Bo'sh javobda hech narsa o'chirilmaydi (skaner ishlamagan bo'lishi mumkin)
  const missing =
    found && found.length > 0
      ? existing.filter((g) => !foundNames.has(key(g.name)) && !foundPaths.has(key(g.exePath)))
      : [];

  const scan = useClubMutation<string, { games: ScannedGame[] }>(
    (id) => ({ path: `/pcs/${id}/scan-games` }),
    {
      onSuccess: (r) => {
        setFound(r.games);
        const init: Record<number, boolean> = {};
        r.games.forEach((g, i) => {
          init[i] = EXE_OK(g.exePath);
        });
        setPicked(init);
        setDrop({});
      },
    },
  );

  const toAdd = fresh.filter(({ g, i }) => picked[i] && EXE_OK(g.exePath)).map(({ g }) => g);
  const toUpdate = updates
    .filter(({ i }) => picked[i])
    .map(({ game, exePath }) => ({ id: game.id, exePath }));
  const toRemove = missing.filter((g) => drop[g.id] !== false);

  const sync = useClubMutation<void, { added: number; updated: number; removed: number }>(
    () => ({
      path: '/games/sync',
      body: {
        add: toAdd.map((g) => ({
          name: g.name.trim().slice(0, 80),
          exePath: g.exePath.trim(),
          args: g.args?.trim() || null,
          groupName: suggestGameGroup(g.exePath),
        })),
        updates: toUpdate,
        removeIds: toRemove.map((g) => g.id),
      },
    }),
    {
      invalidate: ['games'],
      onSuccess: (r) => {
        toast(
          t('games.syncDone')
            .replace('{added}', String(r.added))
            .replace('{updated}', String(r.updated))
            .replace('{removed}', String(r.removed)),
        );
        onClose();
      },
    },
  );

  const changes = toAdd.length + toUpdate.length + toRemove.length;

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('games.scanTitle')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.close')}
          </Button>
          {found && (
            <Button disabled={changes === 0} loading={sync.isPending} onClick={() => sync.mutate()}>
              <RefreshCw className="h-4 w-4" />
              {t('games.syncApply')
                .replace('{added}', String(toAdd.length))
                .replace('{updated}', String(toUpdate.length))
                .replace('{removed}', String(toRemove.length))}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-muted-foreground text-sm">{t('games.scanHint')}</p>
        {online.length === 0 ? (
          <Empty>{t('games.scanNoPc')}</Empty>
        ) : (
          <div className="flex items-end gap-2">
            <Field label={t('games.scanPc')} className="flex-1">
              <select
                className="border-border bg-background h-9 w-full rounded-lg border px-2 text-sm"
                value={selectedPc}
                onChange={(e) => setPcId(e.target.value)}
              >
                {online.map((p) => (
                  <option key={p.id} value={p.id}>
                    PC #{p.number}
                    {p.hostname ? ` — ${p.hostname}` : ''}
                  </option>
                ))}
              </select>
            </Field>
            <Button
              disabled={!selectedPc}
              loading={scan.isPending}
              onClick={() => {
                setFound(null);
                scan.mutate(selectedPc);
              }}
              variant="sky"
            >
              <Search className="h-4 w-4" />
              {t('games.scanRun')}
            </Button>
          </div>
        )}

        {found && found.length === 0 && <Empty>{t('games.scanEmpty')}</Empty>}
        {found &&
          found.length > 0 &&
          fresh.length === 0 &&
          updates.length === 0 &&
          missing.length === 0 && <Empty>{t('games.syncNothing')}</Empty>}
        {fresh.length > 0 && (
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium">
              {t('games.syncNew').replace('{n}', String(fresh.length))}
            </p>
            <div className="border-border divide-border max-h-64 divide-y overflow-y-auto rounded-lg border">
              {fresh.map(({ g, i }) => {
                const ok = EXE_OK(g.exePath);
                return (
                  <label
                    key={i}
                    className={`flex cursor-pointer items-start gap-3 px-3 py-2 text-sm ${ok ? '' : 'opacity-50'}`}
                  >
                    <input
                      type="checkbox"
                      className="mt-1"
                      disabled={!ok}
                      checked={!!picked[i]}
                      onChange={(e) => setPicked((s) => ({ ...s, [i]: e.target.checked }))}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 font-medium">
                        {g.name}
                        {g.source && <Badge tone="neutral">{g.source}</Badge>}
                        {suggestGameGroup(g.exePath) && (
                          <Badge tone="blue">{suggestGameGroup(g.exePath)}</Badge>
                        )}
                      </span>
                      <span className="text-muted-foreground block truncate font-mono text-xs">
                        {g.exePath}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        )}
        {updates.length > 0 && (
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium">
              {t('games.syncUpdated').replace('{n}', String(updates.length))}
            </p>
            <div className="border-border divide-border max-h-64 divide-y overflow-y-auto rounded-lg border">
              {updates.map(({ game, exePath, i }) => (
                <label
                  key={game.id}
                  className="flex cursor-pointer items-start gap-3 px-3 py-2 text-sm"
                >
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={!!picked[i]}
                    onChange={(e) => setPicked((s) => ({ ...s, [i]: e.target.checked }))}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 font-medium">
                      {game.name}
                      <Badge tone="amber">{t('games.syncPathChange')}</Badge>
                    </span>
                    <span className="text-muted-foreground block truncate font-mono text-xs line-through">
                      {game.exePath}
                    </span>
                    <span className="block truncate font-mono text-xs">{exePath}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}
        {missing.length > 0 && (
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium">
              {t('games.syncMissing').replace('{n}', String(missing.length))}
            </p>
            <div className="border-border divide-border max-h-64 divide-y overflow-y-auto rounded-lg border">
              {missing.map((g) => (
                <label
                  key={g.id}
                  className="flex cursor-pointer items-start gap-3 px-3 py-2 text-sm"
                >
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={drop[g.id] !== false}
                    onChange={(e) => setDrop((s) => ({ ...s, [g.id]: e.target.checked }))}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 font-medium">
                      {g.name}
                      <Badge tone="red">{t('games.syncRemove')}</Badge>
                    </span>
                    <span className="text-muted-foreground block truncate font-mono text-xs">
                      {g.exePath}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function GameDialog({
  game,
  groups,
  onClose,
}: {
  game: Game | null;
  groups: string[];
  onClose: () => void;
}) {
  const [groupName, setGroupName] = useState(game?.groupName ?? '');
  const [name, setName] = useState(game?.name ?? '');
  const [exePath, setExePath] = useState(game?.exePath ?? '');
  const [browseOpen, setBrowseOpen] = useState(false);
  const [args, setArgs] = useState(game?.args ?? '');
  const [iconUrl, setIconUrl] = useState(game?.iconUrl ?? '');
  const [iconFile, setIconFile] = useState<File | null>(null);
  const [iconError, setIconError] = useState<string | null>(null);
  const iconFilePreview = useMemo(
    () => (iconFile ? URL.createObjectURL(iconFile) : null),
    [iconFile],
  );
  useEffect(
    () => () => {
      if (iconFilePreview) URL.revokeObjectURL(iconFilePreview);
    },
    [iconFilePreview],
  );
  const [sortOrder, setSortOrder] = useState(String(game?.sortOrder ?? 0));
  const exeOk = isGamePath(exePath);
  const fixedArgs = fixLaunchArgs(exePath, args);
  const valid = name.trim().length > 0 && exeOk;

  // Mavjud o'yinda rasm tanlanishi bilan yuklanadi; yangisida — saqlashda (id paydo bo'lgach)
  const uploadIcon = useClubMutation<File, Game>(
    (file) => {
      const form = new FormData();
      form.append('file', file);
      return { path: `/games/${game!.id}/icon`, body: form };
    },
    {
      invalidate: ['games'],
      success: t('games.iconUploaded'),
      onSuccess: (g) => setIconUrl(g.iconUrl ?? ''),
    },
  );
  const uploadNewIcon = useClubMutation<{ id: string; file: File }, Game>(
    ({ id, file }) => {
      const form = new FormData();
      form.append('file', file);
      return { path: `/games/${id}/icon`, body: form };
    },
    {
      invalidate: ['games'],
      success: t('games.iconUploaded'),
      onSuccess: () => onClose(),
      onError: () => onClose(),
    },
  );
  const iconUploading = uploadIcon.isPending || uploadNewIcon.isPending;
  const save = useClubMutation<void, Game>(
    () => ({
      path: game ? `/games/${game.id}` : '/games',
      method: game ? 'PATCH' : 'POST',
      body: {
        name: name.trim(),
        exePath: exePath.trim(),
        args: args.trim() || null,
        iconUrl: iconUrl.trim() || null,
        groupName: groupName.trim() || null,
        sortOrder: Number(sortOrder) || 0,
      },
    }),
    {
      invalidate: ['games'],
      success: !game && iconFile ? undefined : t('common.saved'),
      onSuccess: (saved) => {
        if (!game && iconFile) uploadNewIcon.mutate({ id: saved.id, file: iconFile });
        else onClose();
      },
    },
  );

  const iconPreview = iconFilePreview ?? assetSrc(iconUrl);
  const chooseIcon = (f: File | null) => {
    if (!f) return;
    uploadIcon.reset();
    setIconError(null);
    const typeOk = f.type
      ? [
          'image/jpeg',
          'image/jpg',
          'image/png',
          'image/webp',
          'image/gif',
          'image/bmp',
          'image/tiff',
        ].includes(f.type)
      : /\.(jpe?g|png|webp|gif|bmp|tiff?)$/i.test(f.name);
    if (!typeOk) {
      setIconError(t('games.iconBadType'));
      return;
    }
    if (f.size > MAX_GAME_ICON_UPLOAD_BYTES) {
      setIconError(t('games.iconTooBig'));
      return;
    }
    if (game) uploadIcon.mutate(f);
    else setIconFile(f);
  };
  const clearIcon = () => {
    uploadIcon.reset();
    setIconError(null);
    setIconFile(null);
    setIconUrl('');
  };
  const iconUploadError = iconError ?? (uploadIcon.error ? errorText(uploadIcon.error) : null);
  // Dastur ikonkasi o'lchamidagi rasm kartada xira chiqadi — ogohlantiramiz
  const [iconSize, setIconSize] = useState<{ src: string; w: number; h: number } | null>(null);
  const tinyIcon =
    iconSize !== null &&
    iconSize.src === iconPreview &&
    iconSize.w < GAME_ICON_TINY_PX &&
    iconSize.h < GAME_ICON_TINY_PX;

  return (
    <Dialog
      open
      onClose={onClose}
      title={game ? t('games.editTitle') : t('games.add')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            disabled={!valid}
            loading={save.isPending || uploadNewIcon.isPending}
            onClick={() => save.mutate()}
          >
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('common.name')}>
          <Input value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field
          label={t('games.exePath')}
          hint={t('games.exeHint')}
          error={exePath && !exeOk ? t('games.exeHint') : null}
        >
          <div className="flex gap-2">
            <Input
              className="font-mono"
              value={exePath}
              maxLength={260}
              onChange={(e) => setExePath(e.target.value)}
            />
            <Button
              type="button"
              variant="outline"
              className="shrink-0"
              onClick={() => setBrowseOpen(true)}
            >
              <FolderOpen className="h-4 w-4" />
              {t('games.pickFromPc')}
            </Button>
          </div>
        </Field>
        <Field label={t('games.group')} hint={t('games.groupHint')}>
          <Input
            value={groupName}
            maxLength={40}
            list="game-groups"
            onChange={(e) => setGroupName(e.target.value)}
          />
          <datalist id="game-groups">
            {groups.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </Field>
        <Field
          label={t('games.args')}
          hint={
            fixedArgs && fixedArgs !== args.trim()
              ? t('games.argsFixed').replace('{args}', fixedArgs)
              : t('games.argsHint')
          }
        >
          <Input
            className="font-mono"
            value={args}
            maxLength={500}
            onChange={(e) => setArgs(e.target.value)}
          />
        </Field>
        <Field label={t('games.icon')} hint={t('games.iconHint')}>
          <div className="flex items-start gap-3">
            {iconPreview ? (
              <img
                src={iconPreview}
                alt=""
                onLoad={(e) =>
                  setIconSize({
                    src: iconPreview,
                    w: e.currentTarget.naturalWidth,
                    h: e.currentTarget.naturalHeight,
                  })
                }
                className="h-24 w-16 shrink-0 rounded-lg object-cover"
              />
            ) : (
              <div className="bg-muted text-muted-foreground flex h-24 w-16 shrink-0 items-center justify-center rounded-lg text-2xl">
                🎮
              </div>
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="game-icon-file"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif,image/bmp,image/tiff,.jpg,.jpeg,.png,.webp,.gif,.bmp,.tif,.tiff"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    e.target.value = '';
                    chooseIcon(f);
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  loading={uploadIcon.isPending}
                  disabled={iconUploading || save.isPending}
                  onClick={() => document.getElementById('game-icon-file')?.click()}
                >
                  {t('games.iconUpload')}
                </Button>
                {iconPreview && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={iconUploading || save.isPending}
                    onClick={clearIcon}
                  >
                    {t('games.iconClear')}
                  </Button>
                )}
              </div>
              {!game && !iconFile && (
                <p className="text-muted-foreground text-xs">{t('games.iconUploadHint')}</p>
              )}
              {iconUploading && (
                <p className="text-muted-foreground flex items-center gap-2 text-xs">
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  {t('games.iconUploading')}
                </p>
              )}
              {!iconUploading && iconUploadError && (
                <p className="text-danger text-xs">{iconUploadError}</p>
              )}
              {!iconUploading && !iconUploadError && uploadIcon.isSuccess && (
                <p className="text-success text-xs">{t('games.iconUploaded')}</p>
              )}
            </div>
          </div>
          {tinyIcon && (
            <p className="text-warning-foreground bg-warning/15 rounded-lg px-3 py-2 text-xs">
              {t('games.iconTiny', { w: iconSize.w, h: iconSize.h, min: GAME_ICON_TINY_PX })}
            </p>
          )}
        </Field>
        <Field label={t('common.order')}>
          <Input
            inputMode="numeric"
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
      </div>
      {browseOpen && (
        <GameFilePicker
          onClose={() => setBrowseOpen(false)}
          onPick={(path, fileName) => {
            setExePath(path);
            if (!name.trim()) {
              setName(fileName.replace(/\.[^.]+$/, '').slice(0, 80));
            }
            setBrowseOpen(false);
          }}
        />
      )}
    </Dialog>
  );
}

type PcFileList = Omit<PcFileListResultPayload, 'requestId'>;

function formatFileSize(size: number): string {
  if (size >= 1024 * 1024) return (size / (1024 * 1024)).toFixed(1) + ' MB';
  if (size >= 1024) return Math.round(size / 1024) + ' KB';
  return size + ' B';
}

function GameFilePicker({
  onPick,
  onClose,
}: {
  onPick: (path: string, fileName: string) => void;
  onClose: () => void;
}) {
  const { club, base } = useClub();
  const pcs = usePcs();
  const online = (pcs.data ?? []).filter((p) => p.status !== 'OFFLINE' && p.hasAgent);
  const [pcId, setPcId] = useState('');
  const selectedPc = pcId || online[0]?.id || '';
  const [path, setPath] = useState<string | null>(null);
  const list = useQuery({
    queryKey: clubKey(club.id, 'game-files', selectedPc, path),
    queryFn: () =>
      api<PcFileList>(`${base}/pcs/${selectedPc}/files`, {
        method: 'POST',
        body: { path },
      }),
    enabled: !!selectedPc,
    retry: false,
  });
  const data = list.data;
  const roots = data?.roots ?? [];
  const entries: PcFileEntry[] = data?.entries ?? [];
  const current = data?.path ?? null;
  const parent = data?.parent ?? null;

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('games.browseTitle')}
      className="max-w-xl"
      footer={
        <Button variant="outline" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        {online.length === 0 ? (
          <Empty>{t('games.scanNoPc')}</Empty>
        ) : (
          <>
            {online.length > 1 && (
              <Field label={t('games.scanPc')}>
                <select
                  className="border-border bg-card h-9 w-full rounded-lg border px-2 text-sm"
                  value={selectedPc}
                  onChange={(e) => {
                    setPcId(e.target.value);
                    setPath(null);
                  }}
                >
                  {online.map((p) => (
                    <option key={p.id} value={p.id}>
                      PC #{p.number}
                      {p.hostname ? ` — ${p.hostname}` : ''}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <p className="text-muted-foreground text-xs">{t('games.browseHint')}</p>
            <div className="flex flex-wrap items-center gap-2">
              {roots.map((r) => (
                <Button
                  key={r.path}
                  type="button"
                  size="sm"
                  variant={current === r.path ? 'blue' : 'outline'}
                  onClick={() => setPath(r.path)}
                >
                  <HardDrive className="h-3.5 w-3.5" />
                  {r.name}
                </Button>
              ))}
              {parent && (
                <Button type="button" size="sm" variant="outline" onClick={() => setPath(parent)}>
                  <ArrowUp className="h-3.5 w-3.5" />
                  {t('games.browseUp')}
                </Button>
              )}
            </div>
            <div className="bg-muted overflow-x-auto rounded-lg px-2.5 py-1.5 font-mono text-xs whitespace-nowrap">
              {current ?? t('games.browseDriveHint')}
            </div>
            <div className="border-border min-h-44 max-h-72 divide-y overflow-y-auto rounded-lg border">
              {list.isPending && selectedPc && <Spinner />}
              {list.isError && <ErrorBox error={list.error} onRetry={() => void list.refetch()} />}
              {!list.isPending && data?.error && (
                <p className="text-danger p-3 text-sm">{t('games.browseError')}</p>
              )}
              {!list.isPending && !list.isError && data && !data.error && entries.length === 0 && (
                <p className="text-muted-foreground p-3 text-sm">{t('games.browseEmpty')}</p>
              )}
              {!list.isPending &&
                !data?.error &&
                entries.map((entry) =>
                  entry.kind === 'dir' ? (
                    <button
                      key={entry.path}
                      type="button"
                      className="hover:bg-muted flex w-full items-center gap-2 px-3 py-2 text-left text-sm"
                      onClick={() => setPath(entry.path)}
                    >
                      <Folder className="text-warning-foreground h-4 w-4 shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                    </button>
                  ) : (
                    <button
                      key={entry.path}
                      type="button"
                      className="hover:bg-muted flex w-full items-center gap-2 px-3 py-2 text-left text-sm"
                      onClick={() => onPick(entry.path, entry.name)}
                    >
                      <File className="text-primary h-4 w-4 shrink-0" />
                      <span className="min-w-0 flex-1 truncate font-mono text-xs">
                        {entry.name}
                      </span>
                      {entry.size != null && (
                        <span className="text-muted-foreground shrink-0 text-xs">
                          {formatFileSize(entry.size)}
                        </span>
                      )}
                    </button>
                  ),
                )}
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
