'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError, errorText, setToken } from '@/lib/api';
import { t } from '@/i18n';
import { Button, Card, Field, Input } from '@/components/ui';
import { LanguageSwitch } from '@/components/locale';
import { Logo } from '@/components/logo';

export default function LoginPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ accessToken: string }>('/auth/admin/login', {
        method: 'POST',
        body: { login: login.trim(), password },
      });
      setToken(res.accessToken);
      qc.clear();
      router.replace('/hall');
    } catch (err) {
      setError(
        err instanceof ApiError && (err.status === 401 || err.status === 400)
          ? t('login.failed')
          : errorText(err),
      );
      setBusy(false);
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center p-4">
      <LanguageSwitch className="absolute top-4 right-4" />
      <Card className="w-full max-w-sm p-7 shadow-lg shadow-primary/5">
        <div className="mb-6">
          <Logo className="text-2xl" markClassName="h-9 w-9" />
          <h1 className="text-muted-foreground mt-3 text-sm">{t('login.title')}</h1>
        </div>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Field label={t('login.login')}>
            <Input
              autoComplete="username"
              autoFocus
              value={login}
              onChange={(e) => setLogin(e.target.value)}
              required
            />
          </Field>
          <Field label={t('login.password')}>
            <Input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </Field>
          {error && <p className="text-danger text-sm">{error}</p>}
          <Button type="submit" size="lg" loading={busy}>
            {t('login.submit')}
          </Button>
        </form>
        <p className="text-muted-foreground mt-5 text-center text-sm">
          {t('login.noAccount')}{' '}
          <Link href="/register" className="text-primary font-semibold hover:underline">
            {t('login.register')}
          </Link>
        </p>
      </Card>
    </main>
  );
}
