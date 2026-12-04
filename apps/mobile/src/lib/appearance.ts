import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { Appearance } from 'react-native';

/**
 * Apparence choisie dans le Profil : clair, sombre, ou comme le téléphone (par défaut).
 * Gardée sur l'appareil (pas une donnée de santé), appliquée à toute l'application via
 * Appearance.setColorScheme : useColorScheme(), et donc useTheme(), suivent ce choix.
 */
export type AppearancePreference = 'light' | 'dark' | 'system';

export const APPEARANCE_OPTIONS: readonly { value: AppearancePreference; label: string }[] = [
  { value: 'light', label: 'Clair' },
  { value: 'dark', label: 'Sombre' },
  { value: 'system', label: 'Système' },
];

const KEY = 'cura.appearance';
let current: AppearancePreference = 'system';
const listeners = new Set<() => void>();

function isPreference(value: unknown): value is AppearancePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

function apply(preference: AppearancePreference) {
  current = preference;
  Appearance.setColorScheme(preference === 'system' ? 'unspecified' : preference);
  listeners.forEach((l) => l());
}

/** Au lancement : reprend le choix enregistré (l'écran de lancement couvre ce court instant). */
export async function restoreAppearance(): Promise<void> {
  try {
    const saved = await SecureStore.getItemAsync(KEY);
    if (isPreference(saved) && saved !== current) apply(saved);
  } catch {
    // Coffre illisible : on garde le réglage du téléphone.
  }
}

export async function setAppearance(preference: AppearancePreference): Promise<void> {
  apply(preference);
  try {
    await SecureStore.setItemAsync(KEY, preference);
  } catch {
    // Non enregistré : le choix vaut pour cette session seulement.
  }
}

export function useAppearance(): AppearancePreference {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}
