/**
 * Thème de l'application cabinet : clair, sombre, ou celui du système (par défaut).
 * Le choix est mémorisé sur le poste ; public/theme-init.js l'applique avant l'affichage.
 */
import { useSyncExternalStore } from 'react';

export type ThemePreference = 'light' | 'dark' | 'system';

const KEY = 'cura.theme';
const listeners = new Set<() => void>();
const systemDark = () => (typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null);

function readPreference(): ThemePreference {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

export function applyTheme(preference: ThemePreference): void {
  const dark = preference === 'dark' || (preference === 'system' && Boolean(systemDark()?.matches));
  const root = document.documentElement;
  root.dataset.theme = dark ? 'dark' : 'light';
  root.style.colorScheme = dark ? 'dark' : 'light';
}

export function setThemePreference(preference: ThemePreference): void {
  try {
    if (preference === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, preference);
  } catch {
    // Stockage indisponible (navigation privée stricte) : le thème vaut pour cette page seulement.
  }
  applyTheme(preference);
  listeners.forEach((l) => l());
}

// Le système passe en sombre (le soir, par exemple) : suivi en direct si le choix est « Système ».
systemDark()?.addEventListener('change', () => {
  if (readPreference() === 'system') applyTheme('system');
});

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribe, readPreference, () => 'system');
}
