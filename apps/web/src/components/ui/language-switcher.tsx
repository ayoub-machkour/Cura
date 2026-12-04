import { LOCALE_NAMES, LOCALES } from '@cura/shared';
import { setLocalePreference, useLocale, useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { cn } from '@/lib/cn';

/** Langue de l'interface (secrétariat) : français ou darija, mémorisée sur ce poste. */
export function LanguageSwitcher() {
  const current = useLocale();
  const t = useText(commonText);
  return (
    <div role="radiogroup" aria-label={t.language} className="flex rounded-md border border-border bg-surface-muted p-0.5">
      {LOCALES.map((value) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={current === value}
          lang={value === 'ar' ? 'ar-MA' : 'fr'}
          onClick={() => setLocalePreference(value)}
          className={cn(
            'flex-1 cursor-pointer rounded-[5px] py-1 text-xs font-medium text-ink-muted transition-colors hover:text-ink',
            current === value && 'bg-surface text-ink shadow-card',
          )}
        >
          {LOCALE_NAMES[value]}
        </button>
      ))}
    </div>
  );
}
