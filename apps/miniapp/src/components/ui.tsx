import type { ReactNode } from 'react';
import { t } from '../i18n';
import { useRouter } from '../lib/router';

export function Page({ title, children }: { title?: string; children: ReactNode }) {
  const { canGoBack, back } = useRouter();
  return (
    <main className="page">
      {title && (
        <header className="page-header">
          {/* Telegram'da BackButton tepada; brauzerda (dev) o'zimizniki */}
          {canGoBack && !window.Telegram?.WebApp?.initData && (
            <button className="link" onClick={back}>
              ← {t('common.back')}
            </button>
          )}
          <h1>{title}</h1>
        </header>
      )}
      {children}
    </main>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={'card ' + className}>{children}</section>;
}

export function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="row">
      <span className="muted">{label}</span>
      <span className="row-value">{value}</span>
    </div>
  );
}

export function Loading() {
  return <div className="center muted">{t('common.loading')}</div>;
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : t('common.error');
  return (
    <Card className="error">
      <p>{message}</p>
      {onRetry && (
        <button className="btn" onClick={onRetry}>
          {t('common.retry')}
        </button>
      )}
    </Card>
  );
}
