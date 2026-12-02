'use client';

import type { CSSProperties, ReactNode } from 'react';
import { t } from '@/i18n';
import { Frame, Qr, useQr } from '../templates/templates';

/**
 * Windows agentining hozirgi ko'rinishi (apps/agent/src/ClubPass.Shell/*.xaml): ranglar, o'lchamlar va
 * matnlar XAML va Texts.cs'dan olingan. WPF Mac'da ishlamagani uchun brauzerda qayta chizilgan.
 */
const C = {
  bg: '#0F1115',
  panel: '#1A1D24',
  text: '#F2F3F5',
  muted: '#9AA0AA',
  accent: '#2AABEE',
  warn: '#F5A524',
  danger: '#E5484D',
  border: '#2A2E37',
};
const font: CSSProperties = { fontFamily: '"Segoe UI", system-ui, sans-serif', color: C.text };
const GAMES = ['Counter-Strike 2', 'Dota 2', 'Bloknot (sinov)'];

function LockScreen({ qr }: { qr: string | null }) {
  return (
    <div className="relative flex h-full flex-col" style={{ ...font, background: C.bg }}>
      <div style={{ margin: '40px 48px 0' }}>
        <div style={{ fontSize: 22, color: C.muted }}>Cyber Arena</div>
        <div style={{ fontSize: 44, fontWeight: 700, marginTop: 4 }}>Kompyuter #3</div>
        <div style={{ fontSize: 18, color: C.muted }}>Standart</div>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center">
        <div style={{ background: '#fff', borderRadius: 16, padding: 20 }}>
          <Qr img={qr} size={320} />
        </div>
        <div style={{ fontSize: 26, fontWeight: 600, marginTop: 28 }}>
          Telegram orqali QR kodni skanerlang
        </div>
        <div style={{ fontSize: 16, color: C.muted, marginTop: 8 }}>
          Telefon kamerasi yoki ClubPass ilovasidagi &quot;QR kodni skanerlash&quot; tugmasi
        </div>
      </div>
      <div style={{ fontSize: 15, color: C.muted, textAlign: 'center', marginBottom: 32 }}>
        &nbsp;
      </div>
    </div>
  );
}

function ActionButton({ bg, children }: { bg: string; children: ReactNode }) {
  return (
    <div
      style={{
        background: bg,
        borderRadius: 8,
        padding: '8px 16px',
        fontSize: 15,
        fontWeight: 600,
        textAlign: 'center',
        color: '#fff',
      }}
    >
      {children}
    </div>
  );
}

function Desktop({ withOrder }: { withOrder?: boolean }) {
  return (
    <div className="relative h-full" style={{ ...font, background: C.bg }}>
      {/* LauncherWindow: Margin 48,40,380,40 */}
      <div style={{ padding: '40px 380px 40px 48px' }}>
        <div style={{ fontSize: 18, color: C.muted }}>Cyber Arena</div>
        <div style={{ fontSize: 34, fontWeight: 700, margin: '2px 0 24px' }}>O&apos;yinlar</div>
        <div className="flex flex-wrap">
          {GAMES.map((g) => (
            <div
              key={g}
              style={{
                width: 150,
                margin: '0 24px 24px 0',
                background: C.panel,
                borderRadius: 12,
                padding: 12,
              }}
            >
              <div
                className="grid place-items-center"
                style={{
                  width: 96,
                  height: 96,
                  borderRadius: 16,
                  background: C.accent,
                  margin: '0 auto',
                }}
              >
                <span style={{ fontSize: 44, fontWeight: 700 }}>{g[0]}</span>
              </div>
              <div style={{ fontSize: 15, marginTop: 10, textAlign: 'center' }}>{g}</div>
            </div>
          ))}
        </div>
      </div>
      {/* SessionWindow: o'ng tepa, 320 px */}
      <div
        className="absolute"
        style={{
          top: 16,
          right: 16,
          width: 320,
          background: C.panel,
          border: `1px solid ${C.border}`,
          borderRadius: 12,
          padding: '12px 16px',
        }}
      >
        <div className="flex justify-between" style={{ fontSize: 13 }}>
          <span style={{ color: C.muted }}>PC #3</span>
          <span style={{ color: C.warn }}>Naqd</span>
        </div>
        <div className="grid grid-cols-2" style={{ marginTop: 6 }}>
          <div>
            <div style={{ fontSize: 12, color: C.muted }}>Foydalanildi</div>
            <div style={{ fontSize: 24, fontWeight: 700 }}>0:24:37</div>
          </div>
          <div>
            <div style={{ fontSize: 12, color: C.muted }}>To&apos;lanadi (naqd)</div>
            <div style={{ fontSize: 18, fontWeight: 600 }}>4 100 so&apos;m</div>
          </div>
        </div>
        <div style={{ fontSize: 13, color: C.muted, marginTop: 4 }}>Taxminan 5 daqiqa</div>
        {withOrder && (
          <div style={{ marginTop: 12, fontSize: 14 }}>
            {[
              ['Coca-Cola 0.5', '12 000'],
              ['Chips', '8 000'],
              ['Hot-dog', '20 000'],
            ].map(([n, p]) => (
              <div
                key={n}
                className="flex justify-between"
                style={{ padding: '6px 0', borderBottom: `1px solid ${C.border}` }}
              >
                <span>{n}</span>
                <span style={{ color: C.muted }}>{p} so&apos;m</span>
              </div>
            ))}
            <div className="flex justify-between" style={{ marginTop: 10 }}>
              <span style={{ color: C.muted }}>Jami:</span>
              <span style={{ fontWeight: 700, fontSize: 16 }}>0 so&apos;m</span>
            </div>
            <div style={{ marginTop: 8 }}>
              <ActionButton bg={C.accent}>Buyurtma berish</ActionButton>
            </div>
          </div>
        )}
        <div className="grid grid-cols-2" style={{ gap: 10, marginTop: 12 }}>
          <ActionButton bg={C.accent}>{withOrder ? 'Yopish' : 'Buyurtma'}</ActionButton>
          <ActionButton bg={C.danger}>Chiqish</ActionButton>
        </div>
      </div>
    </div>
  );
}

function Maintenance() {
  return (
    <div className="flex h-full flex-col" style={{ ...font, background: C.bg }}>
      <div style={{ margin: '40px 48px 0' }}>
        <div style={{ fontSize: 22, color: C.muted }}>Cyber Arena</div>
        <div style={{ fontSize: 44, fontWeight: 700, marginTop: 4 }}>Kompyuter #3</div>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center">
        <div style={{ fontSize: 40, fontWeight: 700, color: C.warn }}>Texnik xizmat</div>
        <div style={{ fontSize: 20, color: C.muted, marginTop: 12 }}>
          Kompyuter vaqtincha ishlamaydi. Administratorga murojaat qiling.
        </div>
      </div>
    </div>
  );
}

export function Legacy() {
  const qr = useQr();
  const screens: [string, string, ReactNode][] = [
    ['lock', t('legacy.lock'), <LockScreen key="l" qr={qr} />],
    ['desktop', t('legacy.desktop'), <Desktop key="d" />],
    ['order', t('legacy.order'), <Desktop key="o" withOrder />],
    ['maintenance', t('legacy.maintenance'), <Maintenance key="m" />],
  ];
  return (
    <main className="min-h-screen px-4 py-8 lg:px-8">
      <h1 className="text-3xl font-extrabold">{t('legacy.title')}</h1>
      <p className="text-muted-foreground mt-1 max-w-3xl">{t('legacy.subtitle')}</p>
      <div className="mt-8 grid grid-cols-1 gap-8 xl:grid-cols-2">
        {screens.map(([id, title, node]) => (
          <section key={id}>
            <div className="text-muted-foreground mb-2 text-sm font-bold tracking-wider uppercase">
              {title}
            </div>
            <Frame>{node}</Frame>
          </section>
        ))}
      </div>
    </main>
  );
}
