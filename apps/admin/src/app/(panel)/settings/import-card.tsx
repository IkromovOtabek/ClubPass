'use client';

import { useMemo, useState, type ChangeEvent } from 'react';
import { FileUp } from 'lucide-react';
import { normalizeUzPhone } from '@clubpass/shared';
import { api, errorText } from '@/lib/api';
import { useClub } from '@/lib/club';
import { parseCsv, sumToTiyinLoose } from '@/lib/csv';
import { formatSum } from '@/lib/money';
import { t } from '@/i18n';
import { useToast } from '@/components/toast';
import { Button, Card, CardHeader, Dialog, Field, Select } from '@/components/ui';

/** Bir so'rovda yuboriladigan qatorlar (server chegarasi 5000) */
const CHUNK = 250;

interface ImportResult {
  total: number;
  credited: number;
  totalCredited: string;
}

async function importRequestId(rows: { phone: string; balance?: string }[]): Promise<string> {
  const data = rows.map((row) => [row.phone, row.balance ?? '0']);
  data.sort(([a], [b]) => a!.localeCompare(b!));
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(data)),
  );
  const bytes = new Uint8Array(digest, 0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Sarlavha nomidan ustunni taxmin qilish (PanCafe/ClubTimer eksportlari: ruscha/inglizcha) */
function guess(header: string[], words: string[]): number {
  return header.findIndex((h) => words.some((w) => h.toLowerCase().includes(w)));
}

/** Boshqa dasturdan (PanCafe, ClubTimer) mijozlar va balanslarni CSV orqali import qilish — faqat egasi. */
export function ImportCard() {
  const { club, base } = useClub();
  const toast = useToast();
  const [rows, setRows] = useState<string[][] | null>(null);
  const [fileName, setFileName] = useState('');
  const [phoneCol, setPhoneCol] = useState(-1);
  const [nameCol, setNameCol] = useState(-1);
  const [balanceCol, setBalanceCol] = useState(-1);
  const [source, setSource] = useState('PanCafe');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const parsed = parseCsv(await file.text());
    setFileName(file.name);
    setRows(parsed);
    setResult(null);
    const header = parsed[0] ?? [];
    setPhoneCol(guess(header, ['tel', 'phone', 'тел', 'номер']));
    setNameCol(guess(header, ['ism', 'name', 'имя', 'фио', 'клиент']));
    setBalanceCol(guess(header, ['balans', 'balance', 'баланс', 'сумма', 'деньги']));
  };

  const prepared = useMemo(() => {
    if (!rows || phoneCol < 0) return null;
    const ok: { phone: string; name?: string; balance?: string }[] = [];
    const bad: number[] = [];
    const seen = new Set<string>();
    rows.slice(1).forEach((r, i) => {
      const phone = normalizeUzPhone(r[phoneCol] ?? '');
      const balance = balanceCol >= 0 ? sumToTiyinLoose(r[balanceCol] ?? '') : '0';
      if (!phone || balance === null || seen.has(phone)) {
        bad.push(i + 2);
        return;
      }
      seen.add(phone);
      const name = nameCol >= 0 ? (r[nameCol] ?? '').slice(0, 64) : '';
      ok.push({ phone, ...(name && { name }), ...(balance !== '0' && { balance }) });
    });
    const total = ok.reduce((s, r) => s + BigInt(r.balance ?? '0'), 0n);
    return { ok, bad, total };
  }, [rows, phoneCol, nameCol, balanceCol]);

  const run = async () => {
    if (!prepared) return;
    setBusy(true);
    const sum: ImportResult = {
      total: 0,
      credited: 0,
      totalCredited: '0',
    };
    try {
      const requestId = await importRequestId(prepared.ok);
      for (let i = 0; i < prepared.ok.length; i += CHUNK) {
        const r = await api<ImportResult>(base + '/customers/import', {
          method: 'POST',
          body: { rows: prepared.ok.slice(i, i + CHUNK), requestId, source },
        });
        sum.total += r.total;
        sum.credited += r.credited;
        sum.totalCredited = (BigInt(sum.totalCredited) + BigInt(r.totalCredited)).toString();
      }
      setResult(sum);
      toast(t('import.done'));
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  if (club.role !== 'OWNER') return null;
  const header = rows?.[0] ?? [];
  const colSelect = (value: number, set: (v: number) => void, optional: boolean) => (
    <Select value={value} onChange={(e) => set(Number(e.target.value))}>
      <option value={-1}>{optional ? t('import.none') : t('import.choose')}</option>
      {header.map((h, i) => (
        <option key={i} value={i}>
          {h || t('import.column', { n: i + 1 })}
        </option>
      ))}
    </Select>
  );

  return (
    <Card>
      <CardHeader title={t('import.title')} icon={FileUp} tone="sky">
        <p className="text-muted-foreground text-xs">{t('import.hint')}</p>
      </CardHeader>
      <div className="flex flex-col gap-3 px-5 pb-4">
        <label className="border-border hover:border-primary flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-4 text-sm">
          <FileUp className="h-4 w-4" />
          {fileName || t('import.pick')}
          <input
            type="file"
            accept=".csv,.txt,text/csv"
            className="sr-only"
            onChange={(e) => void onFile(e)}
          />
        </label>
        {rows && (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label={t('import.phone')}>{colSelect(phoneCol, setPhoneCol, false)}</Field>
              <Field label={t('import.name')}>{colSelect(nameCol, setNameCol, true)}</Field>
              <Field label={t('import.balance')}>
                {colSelect(balanceCol, setBalanceCol, true)}
              </Field>
            </div>
            <Field label={t('import.source')}>
              <Select value={source} onChange={(e) => setSource(e.target.value)}>
                {['PanCafe', 'ClubTimer', 'Boshqa'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </Select>
            </Field>
            {prepared && (
              <div className="bg-muted flex flex-col gap-1 rounded-md p-3 text-sm">
                <div>
                  {t('import.summary', {
                    ok: prepared.ok.length,
                    bad: prepared.bad.length,
                    sum: formatSum(prepared.total.toString()),
                  })}
                </div>
                {prepared.bad.length > 0 && (
                  <div className="text-danger text-xs">
                    {t('import.badRows', {
                      rows:
                        prepared.bad.slice(0, 15).join(', ') +
                        (prepared.bad.length > 15 ? '…' : ''),
                    })}
                  </div>
                )}
                <ul className="text-muted-foreground mt-1 text-xs">
                  {prepared.ok.slice(0, 5).map((r) => (
                    <li key={r.phone} className="tabular">
                      {r.phone} · {r.name ?? '—'} · {formatSum(r.balance ?? '0')}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <Button
              disabled={!prepared || prepared.ok.length === 0}
              loading={busy}
              onClick={() => setConfirm(true)}
            >
              {t('import.run')}
            </Button>
          </>
        )}
        {result && (
          <p className="text-success text-sm font-semibold">
            {t('import.result', {
              total: result.total,
              credited: result.credited,
              sum: formatSum(result.totalCredited),
            })}
          </p>
        )}
      </div>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={t('common.confirm')}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirm(false)}>
              {t('common.cancel')}
            </Button>
            <Button loading={busy} onClick={() => void run()}>
              {t('import.run')}
            </Button>
          </>
        }
      >
        {prepared && (
          <p className="text-sm">
            {t('import.confirm', {
              n: prepared.ok.length,
              sum: formatSum(prepared.total.toString()),
            })}
          </p>
        )}
      </Dialog>
    </Card>
  );
}
