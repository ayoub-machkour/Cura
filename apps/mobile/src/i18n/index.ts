import { isLocale, isRtl, type Locale, setDisplayLocale, zodDarija } from '@cura/shared';
import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { z } from 'zod';
// Version CommonJS : chargeable par Metro (application) comme par Jest (tests).
import zodFr from 'zod/v4/locales/fr.cjs';
import { ar } from './ar';
import { fr, type Messages } from './fr';

/**
 * Langue de l'application : français (par défaut) ou darija, choisie par le patient (Profil, ou
 * accueil avant connexion) et gardée sur le téléphone. Un changement s'applique aussitôt, sans
 * redémarrer : textes, dates, messages de validation, sens de lecture (droite à gauche en darija).
 */
export type { Messages };
const MESSAGES: Record<Locale, Messages> = { fr, ar };
const KEY = 'cura.locale';

let current: Locale = 'fr';
const listeners = new Set<() => void>();

function apply(locale: Locale) {
  current = locale;
  setDisplayLocale(locale);
  z.config(locale === 'ar' ? zodDarija() : zodFr());
  listeners.forEach((l) => l());
}
apply('fr');

/** Au lancement : reprend la langue choisie (l'écran de lancement couvre ce court instant). */
export async function restoreLocale(): Promise<void> {
  try {
    const saved = await SecureStore.getItemAsync(KEY);
    if (isLocale(saved) && saved !== current) apply(saved);
  } catch {
    // Coffre illisible : français.
  }
}

export async function setLocale(locale: Locale): Promise<void> {
  apply(locale);
  try {
    await SecureStore.setItemAsync(KEY, locale);
  } catch {
    // Non enregistrée : la langue vaut pour cette session seulement.
  }
}

/** Langue et textes courants, hors composant (erreurs, notifications système). */
export const getLocale = (): Locale => current;
export const messages = (): Messages => MESSAGES[current];

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useLocale(): Locale {
  return useSyncExternalStore(subscribe, () => current);
}

/** Textes de l'écran dans la langue choisie : `const t = useT(); t.home.book`. */
export function useT(): Messages {
  return MESSAGES[useLocale()];
}

/** Sens de lecture : true en darija. */
export function useRtl(): boolean {
  return isRtl(useLocale());
}
