'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import type { AdminLoginResult } from '@clubpass/shared';
import { api, ApiError, errorText, setToken } from '@/lib/api';
import { t } from '@/i18n';
import { Button, Card, Field, Input } from '@/components/ui';
import { LanguageSwitch } from '@/components/locale';
import { DesktopDownload } from '@/components/desktop-download';
import { Logo } from '@/components/logo';

export default function LoginPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  /** Parol to'g'ri, 2FA kodi kutilmoqda */
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function done(token: string) {
    setToken(token);
    qc.clear();
    router.replace('/hall');
  }

  function fail(err: unknown, wrongText: string) {
    setError(
      err instanceof ApiError && err.code === 'ACCOUNT_LOCKED'
        ? t('login.locked')
        : err instanceof ApiError && (err.status === 401 || err.status === 400)
          ? wrongText
          : errorText(err),
    );
    setBusy(false);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (challenge) {
        const res = await api<{ accessToken: string }>('/auth/admin/2fa', {
          method: 'POST',
          body: { challenge, code },
        });
        done(res.accessToken);
        return;
      }
      const res = await api<AdminLoginResult>('/auth/admin/login', {
        method: 'POST',
        body: { login: login.trim(), password },
      });
      if ('accessToken' in res) {
        done(res.accessToken);
      } else {
        setChallenge(res.challenge);
        setBusy(false);
      }
    } catch (err) {
      if (challenge && err instanceof ApiError && err.message.includes('muddati')) {
        // 5 daqiqalik bosqich tugadi — parolni qaytadan
        setChallenge(null);
        setCode('');
      }
      fail(err, challenge ? t('login.badCode') : t('login.failed'));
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
          {challenge ? (
            <Field label={t('login.code')} hint={t('login.codeHint')}>
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                required
              />
            </Field>
          ) : (
            <>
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
            </>
          )}
          {error && <p className="text-danger text-sm">{error}</p>}
          <Button
            type="submit"
            size="lg"
            loading={busy}
            disabled={challenge !== null && code.length !== 6}
          >
            {challenge ? t('login.verify') : t('login.submit')}
          </Button>
          {challenge && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setChallenge(null);
                setCode('');
                setError(null);
              }}
            >
              {t('common.back')}
            </Button>
          )}
        </form>
        <p className="text-muted-foreground mt-5 text-center text-sm">
          {t('login.noAccount')}{' '}
          <Link href="/register" className="text-primary font-semibold hover:underline">
            {t('login.register')}
          </Link>
        </p>
        <div className="mt-5 empty:hidden">
          <DesktopDownload />
        </div>
      </Card>
    </main>
  );
}
