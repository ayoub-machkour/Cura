import { Monitor, Moon, Sun } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { setThemePreference, type ThemePreference, useThemePreference } from '@/lib/theme';

const OPTIONS: { value: ThemePreference; icon: typeof Sun }[] = [
  { value: 'light', icon: Sun },
  { value: 'dark', icon: Moon },
  { value: 'system', icon: Monitor },
];

/** Apparence : clair, sombre ou comme le système (mémorisé sur ce poste). */
export function ThemeSwitcher() {
  const current = useThemePreference();
  const t = useText(commonText);
  return (
    <div role="radiogroup" aria-label={t.appearance} className="flex rounded-md border border-border bg-surface-muted p-0.5">
      {OPTIONS.map(({ value, icon: Icon }) => {
        const label = t.themes[value];
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={current === value}
            aria-label={label}
            title={label}
            onClick={() => setThemePreference(value)}
            className={cn(
              'flex flex-1 cursor-pointer items-center justify-center rounded-[5px] py-1 text-ink-muted transition-colors hover:text-ink',
              current === value && 'bg-surface text-ink shadow-card',
            )}
          >
            <Icon className="size-3.5" aria-hidden />
          </button>
        );
      })}
    </div>
  );
}
