'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, errorText, setToken } from '@/lib/api';
import { t } from '@/i18n';
import { Button, Card, Field, Input } from '@/components/ui';
import { LanguageSwitch } from '@/components/locale';
import { Logo } from '@/components/logo';
import { LinkCloudForm } from '@/components/glavniy';
import { useOffline } from '@/lib/local-server';

const EMPTY = { clubName: '', address: '', firstName: '', phone: '+998 ', login: '', password: '' };

export default function RegisterPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const info = useQuery({
    queryKey: ['registration'],
    queryFn: () => api<{ enabled: boolean; trialDays: number }>('/auth/registration'),
  });
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Klub serveri (glavniy): yangi klub ochish yoki bulutdagi klubni ko'chirish
  const offline = useOffline();
  const [fromCloud, setFromCloud] = useState(false);
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ accessToken: string; clubId: string }>('/auth/register-club', {
        method: 'POST',
        body: {
          clubName: form.clubName.trim(),
          ...(form.address.trim() && { address: form.address.trim() }),
          firstName: form.firstName.trim(),
          phone: form.phone,
          login: form.login.trim(),
          password: form.password,
        },
      });
      setToken(res.accessToken);
      try {
        localStorage.setItem('clubpass.admin.club', res.clubId);
      } catch {
        // ahamiyatsiz
      }
      qc.clear();
      // Yangi klub — noldan ulash qo'llanmasidan boshlaydi
      router.replace('/guide');
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 409
          ? t('register.loginTaken')
          : err instanceof ApiError && err.status === 403
            ? t('register.closed')
            : errorText(err),
      );
      setBusy(false);
    }
  }

  const closed = info.data?.enabled === false;

  return (
    <main className="relative flex min-h-screen items-center justify-center p-4 py-12">
      <LanguageSwitch className="absolute top-4 right-4" />
      <Card className="w-full max-w-md p-7 shadow-lg shadow-primary/5">
        <div className="mb-6">
          <Logo className="text-2xl" markClassName="h-9 w-9" />
          <h1 className="mt-4 text-lg font-bold">
            {t(fromCloud ? 'cloudLink.registerTitle' : 'register.title')}
          </h1>
          {info.data && !fromCloud && (
            <p className="text-muted-foreground mt-1 text-sm">
              {t('register.subtitle', { days: info.data.trialDays })}
            </p>
          )}
        </div>
        {closed ? (
          <p className="text-danger text-sm">{t('register.closed')}</p>
        ) : fromCloud ? (
          <LinkCloudForm
            path="/local/cloud/link"
            onLinked={() => {
              qc.clear();
              router.replace('/login');
            }}
          />
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-4">
            <div className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
              {t('register.club')}
            </div>
            <Field label={t('register.clubName')}>
              <Input
                value={form.clubName}
                onChange={set('clubName')}
                required
                minLength={2}
                autoFocus
              />
            </Field>
            <Field label={t('register.address')}>
              <Input value={form.address} onChange={set('address')} maxLength={255} />
            </Field>
            <div className="text-muted-foreground mt-2 text-xs font-semibold tracking-wide uppercase">
              {t('register.owner')}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('register.firstName')}>
                <Input
                  value={form.firstName}
                  onChange={set('firstName')}
                  required
                  autoComplete="given-name"
                />
              </Field>
              <Field label={t('register.phone')}>
                <Input
                  type="tel"
                  value={form.phone}
                  onChange={set('phone')}
                  placeholder={t('register.phoneHint')}
                  required
                  autoComplete="tel"
                />
              </Field>
            </div>
            <Field label={t('login.login')} hint={t('staff.loginHint')}>
              <Input
                value={form.login}
                onChange={set('login')}
                required
                minLength={3}
                pattern="[A-Za-z0-9._\-]+"
                autoComplete="username"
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
            {error && <p className="text-danger text-sm">{error}</p>}
            <Button type="submit" size="lg" loading={busy}>
              {t('register.submit')}
            </Button>
          </form>
        )}
        {offline && !closed && (
          <Button
            variant="outline"
            className="mt-4 w-full"
            onClick={() => setFromCloud((v) => !v)}
          >
            {t(fromCloud ? 'cloudLink.newClub' : 'cloudLink.registerTitle')}
          </Button>
        )}
        <p className="text-muted-foreground mt-5 text-center text-sm">
          {t('register.haveAccount')}{' '}
          <Link href="/login" className="text-primary font-semibold hover:underline">
            {t('login.submit')}
          </Link>
        </p>
      </Card>
    </main>
  );
}
