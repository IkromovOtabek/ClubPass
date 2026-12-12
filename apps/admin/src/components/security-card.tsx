'use client';

import { useState } from 'react';
import QRCode from 'qrcode';
import { useQueryClient } from '@tanstack/react-query';
import { KeyRound, ShieldCheck } from 'lucide-react';
import type { TotpSetupResult } from '@clubpass/shared';
import { api, ApiError, errorText, setToken } from '@/lib/api';
import { useClub, useMe } from '@/lib/club';
import { t } from '@/i18n';
import { useToast } from '@/components/toast';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Dialog,
  Field,
  Input,
  Spinner,
  Switch,
} from '@/components/ui';

function credentialError(err: unknown): string {
  if (err instanceof ApiError && err.code === 'ACCOUNT_LOCKED') return t('login.locked');
  return errorText(err);
}

/** Xodimning o'z xavfsizligi: 2FA, panel qulfi PIN'i; egasi — klubda 2FA'ni majburiy qilish. */
export function SecurityCard({ compact = false }: { compact?: boolean }) {
  const me = useMe();
  const [dialog, setDialog] = useState<'enable' | 'disable' | 'pin' | 'password' | null>(null);
  if (me.isPending) return <Spinner />;
  if (!me.data) return null;
  const { twoFactorEnabled, hasPin } = me.data;

  return (
    <Card>
      <CardHeader title={t('security.title')} icon={ShieldCheck} tone="primary">
        <p className="text-muted-foreground text-xs">{t('security.hint')}</p>
      </CardHeader>
      <div className="divide-border flex flex-col divide-y px-5 pb-4">
        <div className="flex flex-wrap items-center gap-3 py-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-sm font-semibold">
              {t('security.twoFactor')}
              <Badge tone={twoFactorEnabled ? 'green' : 'neutral'}>
                {twoFactorEnabled ? t('common.active') : t('common.inactive')}
              </Badge>
            </div>
            <p className="text-muted-foreground text-xs">{t('security.twoFactorHint')}</p>
          </div>
          <Button
            size="sm"
            variant={twoFactorEnabled ? 'outline' : 'default'}
            onClick={() => setDialog(twoFactorEnabled ? 'disable' : 'enable')}
          >
            {twoFactorEnabled ? t('security.disable') : t('security.enable')}
          </Button>
        </div>
        {!compact && (
          <div className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-sm font-semibold">
                {t('security.pin')}
                <Badge tone={hasPin ? 'green' : 'neutral'}>
                  {hasPin ? t('common.active') : t('common.inactive')}
                </Badge>
              </div>
              <p className="text-muted-foreground text-xs">{t('security.pinHint')}</p>
            </div>
            <Button size="sm" variant="violet" onClick={() => setDialog('pin')}>
              <KeyRound className="h-4 w-4" />
              {hasPin ? t('common.edit') : t('security.setPin')}
            </Button>
          </div>
        )}
        {!compact && (
          <div className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">{t('security.password')}</div>
              <p className="text-muted-foreground text-xs">{t('security.passwordHint')}</p>
            </div>
            <Button size="sm" variant="outline" onClick={() => setDialog('password')}>
              <KeyRound className="h-4 w-4" />
              {t('security.changePassword')}
            </Button>
          </div>
        )}
        {!compact && <RequireTwoFactor myTwoFactor={twoFactorEnabled} />}
      </div>
      {dialog === 'enable' && <EnableDialog onClose={() => setDialog(null)} />}
      {dialog === 'disable' && <DisableDialog onClose={() => setDialog(null)} />}
      {dialog === 'pin' && <PinDialog hasPin={hasPin} onClose={() => setDialog(null)} />}
      {dialog === 'password' && <PasswordDialog onClose={() => setDialog(null)} />}
    </Card>
  );
}

function PasswordDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const valid = password.length > 0 && newPassword.length >= 8 && newPassword === confirm;
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const { accessToken } = await api<{ accessToken: string }>('/admin/me/password', {
        method: 'PUT', body: { password, newPassword },
      });
      setToken(accessToken);
      toast(t('common.saved'));
      onClose();
    } catch (err) {
      setError(credentialError(err));
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('security.changePassword')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button loading={busy} disabled={!valid} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('security.currentPassword')}>
          <Input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Field label={t('security.newPassword')} hint={t('security.passwordRule')}>
          <Input
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
        </Field>
        <Field
          label={t('security.confirmNewPassword')}
          error={
            confirm.length > 0 && confirm !== newPassword ? t('security.passwordMismatch') : null
          }
        >
          <Input
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </Field>
        {error && <p className="text-danger text-sm">{error}</p>}
      </div>
    </Dialog>
  );
}

function RequireTwoFactor({ myTwoFactor }: { myTwoFactor: boolean }) {
  const { club, base } = useClub();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (club.role !== 'OWNER') return null;
  const toggle = async (v: boolean) => {
    setBusy(true);
    try {
      await api(base, { method: 'PATCH', body: { require2fa: v } });
      await qc.invalidateQueries({ queryKey: ['clubs'] });
      toast(t('common.saved'));
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">{t('security.require')}</div>
        <p className="text-muted-foreground text-xs">
          {myTwoFactor ? t('security.requireHint') : t('security.requireNeedsOwn')}
        </p>
      </div>
      <Switch
        checked={club.require2fa}
        disabled={busy || (!myTwoFactor && !club.require2fa)}
        onChange={(v) => void toggle(v)}
        label={t('security.require')}
      />
    </div>
  );
}

function CodeInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Input
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
    />
  );
}

function EnableDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [setup, setSetup] = useState<TotpSetupResult | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const beginSetup = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api<TotpSetupResult>('/admin/me/2fa/setup', {
        method: 'POST', body: { password },
      });
      setQr(await QRCode.toDataURL(result.otpauthUrl, { margin: 1, width: 360 }));
      setSetup(result);
      setPassword('');
    } catch (err) {
      setError(credentialError(err));
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const { accessToken } = await api<{ accessToken: string }>('/admin/me/2fa/enable', {
        method: 'POST', body: { code },
      });
      setToken(accessToken);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['me'] }),
        qc.invalidateQueries({ queryKey: ['clubs'] }),
      ]);
      toast(t('security.enabled'));
      onClose();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? t('login.badCode') : errorText(err));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('security.enableTitle')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={setup ? code.length !== 6 : !password}
            onClick={() => void (setup ? submit() : beginSetup())}
          >
            {t(setup ? 'security.enable' : 'security.verifyPassword')}
          </Button>
        </>
      }
    >
      {setup ? (
        <>
          <ol className="text-muted-foreground mb-3 list-decimal space-y-1 pl-5 text-sm">
            <li>{t('security.step1')}</li>
            <li>{t('security.step2')}</li>
            <li>{t('security.step3')}</li>
          </ol>
          {qr && <img src={qr} alt="QR" className="mx-auto mb-2 h-44 w-44 rounded-md bg-white p-2" />}
          <p className="text-muted-foreground mb-3 text-center font-mono text-xs break-all select-all">
            {setup.secret}
          </p>
          <Field label={t('login.code')}>
            <CodeInput value={code} onChange={setCode} />
          </Field>
        </>
      ) : (
        <Field label={t('security.currentPassword')}>
          <Input type="password" autoComplete="current-password" value={password}
            onChange={(event) => setPassword(event.target.value)} />
        </Field>
      )}
      {error && <p className="text-danger mt-2 text-sm">{error}</p>}
    </Dialog>
  );
}

function DisableDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const { accessToken } = await api<{ accessToken: string }>('/admin/me/2fa/disable', {
        method: 'POST', body: { password, code },
      });
      setToken(accessToken);
      await qc.invalidateQueries({ queryKey: ['me'] });
      toast(t('security.disabled'));
      onClose();
    } catch (err) {
      setError(credentialError(err));
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('security.disableTitle')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            loading={busy}
            disabled={!password || code.length !== 6}
            onClick={() => void submit()}
          >
            {t('security.disable')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('login.password')}>
          <Input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Field label={t('login.code')}>
          <CodeInput value={code} onChange={setCode} />
        </Field>
        {error && <p className="text-danger text-sm">{error}</p>}
      </div>
    </Dialog>
  );
}

function PinDialog({ hasPin, onClose }: { hasPin: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (value: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await api('/admin/me/pin', { method: 'PUT', body: { password, pin: value } });
      await qc.invalidateQueries({ queryKey: ['me'] });
      toast(t('common.saved'));
      onClose();
    } catch (err) {
      setError(credentialError(err));
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('security.pin')}
      footer={
        <>
          {hasPin && (
            <Button
              variant="ghost"
              className="text-danger mr-auto"
              disabled={!password || busy}
              onClick={() => void save(null)}
            >
              {t('security.removePin')}
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={!password || !/^\d{4,6}$/.test(pin)}
            onClick={() => void save(pin)}
          >
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('security.newPin')} hint={t('security.pinRule')}>
          <Input
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
        <Field label={t('security.confirmPassword')}>
          <Input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {error && <p className="text-danger text-sm">{error}</p>}
      </div>
    </Dialog>
  );
}
