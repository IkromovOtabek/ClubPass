import { LOCALES, setLocale, t, useLocale } from '../i18n';

/** UZ | RU almashtirgich (tanlov saqlanadi) */
export function LangSwitch() {
  const locale = useLocale();
  return (
    <div className="lang-switch" role="group" aria-label={t('lang.label')}>
      {LOCALES.map((l) => (
        <button
          key={l}
          type="button"
          title={t(`lang.${l}`)}
          className={l === locale ? 'active' : ''}
          onClick={() => setLocale(l)}
        >
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
