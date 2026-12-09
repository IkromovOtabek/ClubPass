'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { KeyRound, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { api } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { useClubMutation } from '@/lib/queries';
import type { StaffRole } from '@/lib/types';
import { t } from '@/i18n';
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
  Select,
  Spinner,
} from '@/components/ui';

interface StaffMember {
  id: string;
  role: StaffRole;
  createdAt: string;
  user: { id: string; login: string | null; firstName: string | null };
}
type Assignable = 'ADMIN' | 'CASHIER';

const roleTone = { OWNER: 'blue', ADMIN: 'green', CASHIER: 'neutral' } as const;
const LOGIN_RE = /^[A-Za-z0-9._-]{3,64}$/;

/** Xodimlar: egasi va administrator ko'radi, faqat egasi qo'shadi / o'zgartiradi / o'chiradi. */
export function StaffCard({
  onConfirm,
}: {
  onConfirm: (c: { text: string; run: () => void }) => void;
}) {
  const { club, base, can } = useClub();
  const owner = can('OWNER');
  const staff = useQuery({
    queryKey: clubKey(club.id, 'staff'),
    queryFn: () => api<StaffMember[]>(base + '/staff'),
  });
  const [edit, setEdit] = useState<StaffMember | 'new' | null>(null);
  const remove = useClubMutation<StaffMember>(
    (s) => ({ path: `/staff/${s.id}`, method: 'DELETE' }),
    {
      invalidate: ['staff'],
      success: t('common.saved'),
    },
  );

  return (
    <Card className="h-full">
      <CardHeader
        title={t('staff.title')}
        icon={Users}
        tone="success"
        action={
          owner && (
            <Button size="sm" variant="outline" onClick={() => setEdit('new')}>
              <Plus className="h-4 w-4" />
              {t('staff.add')}
            </Button>
          )
        }
      >
        <p className="text-muted-foreground text-xs">{t('staff.hint')}</p>
      </CardHeader>
      <div className="px-5 pb-4">
        {staff.isPending && <Spinner />}
        {staff.isError && <ErrorBox error={staff.error} />}
        {staff.data?.length === 0 && <Empty>{t('common.empty')}</Empty>}
        <ul className="divide-border divide-y">
          {staff.data?.map((s) => (
            <li key={s.id} className="flex items-center gap-3 py-2.5 text-sm">
              <div className="bg-muted grid h-9 w-9 shrink-0 place-items-center rounded-full font-bold uppercase">
                {(s.user.firstName ?? s.user.login ?? '?').slice(0, 1)}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{s.user.firstName ?? '—'}</div>
                <div className="text-muted-foreground truncate font-mono text-xs">
                  {s.user.login}
                </div>
              </div>
              <Badge tone={roleTone[s.role]}>{t(`role.${s.role}`)}</Badge>
              {owner && s.role !== 'OWNER' && (
                <>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t('common.edit')}
                    onClick={() => setEdit(s)}
                  >
                    <Pencil className="h-4 w-4 text-sky-500" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t('common.delete')}
                    onClick={() =>
                      onConfirm({
                        text: t('staff.deleteConfirm', {
                          name: s.user.firstName ?? s.user.login ?? '',
                        }),
                        run: () => remove.mutate(s),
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
      {edit && <StaffDialog member={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </Card>
  );
}

function StaffDialog({ member, onClose }: { member: StaffMember | null; onClose: () => void }) {
  const [firstName, setFirstName] = useState(member?.user.firstName ?? '');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Assignable>(
    member?.role === 'ADMIN' || member?.role === 'CASHIER' ? member.role : 'CASHIER',
  );
  const loginOk = !!member || LOGIN_RE.test(login.trim());
  const passwordOk = member ? password === '' || password.length >= 8 : password.length >= 8;
  const valid = firstName.trim().length > 0 && loginOk && passwordOk;

  const save = useClubMutation<void>(
    () =>
      member
        ? {
            path: `/staff/${member.id}`,
            method: 'PATCH',
            body: { firstName: firstName.trim(), role, ...(password && { password }) },
          }
        : {
            path: '/staff',
            body: { firstName: firstName.trim(), login: login.trim(), password, role },
          },
    { invalidate: ['staff'], success: t('common.saved'), onSuccess: onClose },
  );

  return (
    <Dialog
      open
      onClose={onClose}
      title={member ? t('staff.editTitle') : t('staff.add')}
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
        <Field label={t('staff.name')}>
          <Input
            value={firstName}
            maxLength={64}
            autoFocus
            onChange={(e) => setFirstName(e.target.value)}
          />
        </Field>
        {!member && (
          <Field
            label={t('login.login')}
            hint={t('staff.loginHint')}
            error={login && !loginOk ? t('staff.loginHint') : null}
          >
            <Input
              className="font-mono"
              value={login}
              maxLength={64}
              autoComplete="off"
              onChange={(e) => setLogin(e.target.value)}
            />
          </Field>
        )}
        <Field
          label={member ? t('staff.newPassword') : t('login.password')}
          hint={member ? t('staff.newPasswordHint') : t('staff.passwordHint')}
          error={password && !passwordOk ? t('staff.passwordHint') : null}
        >
          <div className="relative">
            <KeyRound className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <Input
              className="pl-9"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        </Field>
        <Field label={t('staff.role')} hint={t(`staff.roleHint.${role}`)}>
          <Select value={role} onChange={(e) => setRole(e.target.value as Assignable)}>
            <option value="CASHIER">{t('role.CASHIER')}</option>
            <option value="ADMIN">{t('role.ADMIN')}</option>
          </Select>
        </Field>
      </div>
    </Dialog>
  );
}
