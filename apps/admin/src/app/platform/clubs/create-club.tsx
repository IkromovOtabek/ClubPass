'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ClubHostingValues } from '@clubpass/shared';
import { api, ApiError, errorText } from '@/lib/api';
import type { PlatformClub } from '@/lib/types';
import { t } from '@/i18n';
import { useToast } from '@/components/toast';
import { Button, Dialog, Field, Input, Select } from '@/components/ui';

const EMPTY = {
  clubName: '',
  address: '',
  firstName: '',
  phone: '+998 ',
  login: '',
  password: '',
  status: 'TRIAL' as 'TRIAL' | 'ACTIVE',
  trialDays: '7',
  hosting: 'ONLINE' as PlatformClub['hosting'],
};

/** Super admin: yangi klub egasi (login/parol) va uning klubi. */
export function CreateClubDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const create = useMutation({
    mutationFn: () =>
      api<PlatformClub>('/platform/clubs', {
        method: 'POST',
        body: {
          clubName: form.clubName.trim(),
          ...(form.address.trim() && { address: form.address.trim() }),
          firstName: form.firstName.trim(),
          phone: form.phone,
          login: form.login.trim(),
          password: form.password,
          status: form.status,
          hosting: form.hosting,
          ...(form.status === 'TRIAL' && { trialDays: Number(form.trialDays) }),
        },
      }),
    onSuccess: async (club) => {
      await qc.invalidateQueries({ queryKey: ['platform'] });
      toast(t('platform.created', { name: club.name }));
      onClose();
    },
    onError: (err) =>
      setError(
        err instanceof ApiError && err.status === 409 ? t('register.loginTaken') : errorText(err),
      ),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    create.mutate();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('platform.addClub')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="platform-create" loading={create.isPending}>
            {t('platform.addClubSubmit')}
          </Button>
        </>
      }
    >
      <form id="platform-create" onSubmit={submit} className="flex flex-col gap-4">
        <Field label={t('register.clubName')}>
          <Input
            value={form.clubName}
            onChange={set('clubName')}
            required
            minLength={2}
            maxLength={120}
          />
        </Field>
        <Field label={t('register.address')}>
          <Input value={form.address} onChange={set('address')} maxLength={255} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('platform.ownerName')}>
            <Input value={form.firstName} onChange={set('firstName')} required maxLength={64} />
          </Field>
          <Field label={t('register.phone')}>
            <Input
              type="tel"
              value={form.phone}
              onChange={set('phone')}
              placeholder={t('register.phoneHint')}
              required
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('login.login')} hint={t('staff.loginHint')}>
            <Input
              value={form.login}
              onChange={set('login')}
              required
              minLength={3}
              pattern="[A-Za-z0-9._\-]+"
              autoComplete="off"
            />
          </Field>
          <Field label={t('login.password')} hint={t('staff.passwordHint')}>
            <Input
              type="password"
              value={form.password}
              onChange={set('password')}
              required
              minLength={8}
              autoComplete="new-password"
            />
          </Field>
        </div>
        <Field label={t('platform.hosting')} hint={t(`platform.hostingHint.${form.hosting}`)}>
          <Select value={form.hosting} onChange={set('hosting')}>
            {ClubHostingValues.map((h) => (
              <option key={h} value={h}>
                {t(`platform.hosting.${h}`)}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('platform.status')}>
            <Select value={form.status} onChange={set('status')}>
              {(['TRIAL', 'ACTIVE'] as const).map((s) => (
                <option key={s} value={s}>
                  {t(`access.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
          {form.status === 'TRIAL' && (
            <Field label={t('platform.trialDays')}>
              <Input
                type="number"
                min={1}
                max={365}
                value={form.trialDays}
                onChange={set('trialDays')}
                required
              />
            </Field>
          )}
        </div>
        {error && <p className="text-danger text-sm">{error}</p>}
      </form>
    </Dialog>
  );
}
