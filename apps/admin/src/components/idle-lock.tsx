'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Lock, LogOut } from 'lucide-react';
import { PANEL_IDLE_LOCK_MIN } from '@clubpass/shared';
import { api, ApiError, errorText } from '@/lib/api';
import { useMe } from '@/lib/club';
import { t } from '@/i18n';
import { Button, Card, Field, Input } from '@/components/ui';

const LOCK_KEY = 'clubpass.admin.locked';
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'mousemove', 'wheel', 'touchstart'] as const;

function storedLocked(): boolean {
  try {
    return sessionStorage.getItem(LOCK_KEY) === '1';
  } catch {
    return false;
  }
}

function persist(locked: boolean) {
  try {
    if (locked) sessionStorage.setItem(LOCK_KEY, '1');
    else sessionStorage.removeItem(LOCK_KEY);
  } catch {
    // brauzer xotirasi yopiq
  }
}

/**
 * `PANEL_IDLE_LOCK_MIN` daqiqa harakatsizlikdan keyin panelni qulflaydi (sahifa yangilansa ham
 * qulf saqlanadi). Ochish — PIN (o'rnatilgan bo'lsa) yoki parol, server tekshiradi; 5 xatoda
 * hisob bloklanadi va panel chiqib ketadi. Real vaqt hodisalari (buyurtma ovozi) ishlayveradi.
 */
export function IdleLock({ onLogout }: { onLogout: () => void }) {
  const me = useMe();
  const [locked, setLocked] = useState(storedLocked);
  // 0 — hali belgilanmagan: effekt ichida joriy vaqt bilan to'ldiriladi
  const last = useRef(0);

  useEffect(() => {
    if (locked) return;
    last.current = Date.now();
    const touch = () => {
      last.current = Date.now();
    };
    for (const e of ACTIVITY_EVENTS) window.addEventListener(e, touch, { passive: true });
    const timer = window.setInterval(() => {
      if (Date.now() - last.current >= PANEL_IDLE_LOCK_MIN * 60_000) {
        persist(true);
        setLocked(true);
      }
    }, 15_000);
    return () => {
      for (const e of ACTIVITY_EVENTS) window.removeEventListener(e, touch);
      window.clearInterval(timer);
    };
  }, [locked]);

  if (!locked || !me.data) return null;
  return (
    <LockScreen
      name={me.data.firstName ?? me.data.login ?? ''}
      usePin={me.data.hasPin}
      onUnlocked={() => {
        persist(false);
        last.current = Date.now();
        setLocked(false);
      }}
      onLogout={() => {
        persist(false);
        onLogout();
      }}
    />
  );
}

function LockScreen({
  name,
  usePin,
  onUnlocked,
  onLogout,
}: {
  name: string;
  usePin: boolean;
  onUnlocked: () => void;
  onLogout: () => void;
}) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/admin/me/unlock', {
        method: 'POST',
        body: usePin ? { pin: value } : { password: value },
      });
      onUnlocked();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ACCOUNT_LOCKED') {
        onLogout();
        return;
      }
      setError(
        err instanceof ApiError && err.status === 401
          ? usePin
            ? t('lock.badPin')
            : t('login.failed')
          : errorText(err),
      );
      setValue('');
      setBusy(false);
    }
  }

  return (
    <div className="bg-background/95 fixed inset-0 z-[100] flex items-center justify-center p-4 backdrop-blur">
      <Card className="w-full max-w-xs p-6 text-center shadow-lg">
        <div className="bg-primary/12 text-primary mx-auto grid h-12 w-12 place-items-center rounded-2xl">
          <Lock className="h-5 w-5" />
        </div>
        <h2 className="mt-4 text-lg font-extrabold">{t('lock.title')}</h2>
        <p className="text-muted-foreground mt-1 text-sm">{t('lock.text', { name })}</p>
        <form onSubmit={submit} className="mt-5 flex flex-col gap-3 text-left">
          <Field label={usePin ? t('security.pin') : t('login.password')}>
            <Input
              type="password"
              autoFocus
              inputMode={usePin ? 'numeric' : undefined}
              maxLength={usePin ? 6 : 128}
              autoComplete={usePin ? 'off' : 'current-password'}
              value={value}
              onChange={(e) =>
                setValue(usePin ? e.target.value.replace(/\D/g, '') : e.target.value)
              }
            />
          </Field>
          {error && <p className="text-danger text-sm">{error}</p>}
          <Button type="submit" loading={busy} disabled={!value}>
            {t('lock.unlock')}
          </Button>
          <Button type="button" variant="ghost" onClick={onLogout}>
            <LogOut className="h-4 w-4" />
            {t('nav.logout')}
          </Button>
        </form>
      </Card>
    </div>
  );
}
