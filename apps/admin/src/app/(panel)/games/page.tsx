'use client';

import { useState } from 'react';
import { Pencil, Plus, Gamepad2 } from 'lucide-react';
import { useClub } from '@/lib/club';
import { useClubMutation, useGames } from '@/lib/queries';
import type { Game } from '@/lib/types';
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
  Spinner,
  Switch,
} from '@/components/ui';

const EXE_RE = /^[A-Za-z]:\\.+\.exe$/i;

export default function GamesPage() {
  const { isManager } = useClub();
  const games = useGames();
  const [edit, setEdit] = useState<Game | 'new' | null>(null);
  const toggle = useClubMutation<Game>(
    (g) => ({ path: `/games/${g.id}`, method: 'PATCH', body: { isActive: !g.isActive } }),
    { invalidate: ['games'] },
  );

  return (
    <>
      <PageHeader
        title={t('games.title')}
        icon={Gamepad2}
        actions={
          isManager && (
            <Button onClick={() => setEdit('new')}>
              <Plus className="h-4 w-4" />
              {t('games.add')}
            </Button>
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
                <th className="px-4 py-2 font-medium">{t('common.active')}</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {games.data.map((g) => (
                <tr key={g.id} className={g.isActive ? '' : 'opacity-60'}>
                  <td className="px-4 py-2 font-medium">
                    <span className="flex items-center gap-2">
                      {g.iconUrl && (
                        <img src={g.iconUrl} alt="" className="h-6 w-6 rounded object-cover" />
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
                      label={t('common.active')}
                    />
                  </td>
                  <td className="px-4 py-2 text-right">
                    {isManager && (
                      <Button
                        size="icon"
                        variant="ghost"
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
    </>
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
  const [args, setArgs] = useState(game?.args ?? '');
  const [iconUrl, setIconUrl] = useState(game?.iconUrl ?? '');
  const [sortOrder, setSortOrder] = useState(String(game?.sortOrder ?? 0));
  const exeOk = EXE_RE.test(exePath.trim());
  const valid = name.trim().length > 0 && exeOk;

  const save = useClubMutation<void>(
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
    { invalidate: ['games'], success: t('common.saved'), onSuccess: onClose },
  );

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
          <Button disabled={!valid} loading={save.isPending} onClick={() => save.mutate()}>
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
          <Input
            className="font-mono"
            value={exePath}
            maxLength={260}
            onChange={(e) => setExePath(e.target.value)}
          />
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
        <Field label={t('games.args')}>
          <Input value={args} maxLength={500} onChange={(e) => setArgs(e.target.value)} />
        </Field>
        <Field label={t('games.icon')}>
          <Input value={iconUrl} type="url" onChange={(e) => setIconUrl(e.target.value)} />
        </Field>
        <Field label={t('common.order')}>
          <Input
            inputMode="numeric"
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
      </div>
    </Dialog>
  );
}
