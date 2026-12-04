import { Monitor, Moon, Sun } from 'lucide-react';
import { cn } from '@/lib/cn';
import { setThemePreference, type ThemePreference, useThemePreference } from '@/lib/theme';

const OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Clair', icon: Sun },
  { value: 'dark', label: 'Sombre', icon: Moon },
  { value: 'system', label: 'Système', icon: Monitor },
];

/** Apparence : clair, sombre ou comme le système (mémorisé sur ce poste). */
export function ThemeSwitcher() {
  const current = useThemePreference();
  return (
    <div role="radiogroup" aria-label="Apparence" className="flex rounded-md border border-border bg-surface-muted p-0.5">
      {OPTIONS.map(({ value, label, icon: Icon }) => (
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
      ))}
    </div>
  );
}
