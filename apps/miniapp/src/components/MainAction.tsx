import { useEffect, useRef } from 'react';
import { getWebApp } from '../lib/telegram';

interface Props {
  text: string;
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
}

/**
 * Asosiy amal: Telegram ichida — pastdagi MainButton, brauzerda (dev) — oddiy tugma.
 */
export function MainAction({ text, onClick, disabled = false, loading = false }: Props) {
  const wa = getWebApp();
  const handler = useRef(onClick);
  useEffect(() => {
    handler.current = onClick;
  });

  useEffect(() => {
    if (!wa) return;
    const btn = wa.MainButton;
    const cb = () => handler.current();
    btn.setText(text).show().onClick(cb);
    if (disabled) btn.disable();
    else btn.enable();
    if (loading) btn.showProgress(false);
    else btn.hideProgress();
    return () => {
      btn.offClick(cb);
      btn.hideProgress().hide();
    };
  }, [wa, text, disabled, loading]);

  if (wa) return null;
  return (
    <button className="btn btn-primary btn-main" onClick={onClick} disabled={disabled || loading}>
      {loading ? '…' : text}
    </button>
  );
}
