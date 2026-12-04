import { isLocale, isRtl, type Locale, setDisplayLocale, zodDarija } from '@cura/shared';
import { createContext, type ReactNode, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { z } from 'zod';
import zodFr from 'zod/v4/locales/fr.js';
import type { StaffRole } from '@/features/auth/session';

/**
 * Langue du site : français pour tout le cabinet ; la SECRÉTAIRE peut passer en darija (lettres
 * arabes, de droite à gauche), choix gardé sur son poste. Le médecin, l'administrateur et le
 * stagiaire restent en français (vocabulaire médical, dossiers).
 *
 * Textes : chaque fonctionnalité déclare les siens dans les deux langues (`localized`), et les lit
 * avec `useText`. TypeScript refuse une traduction manquante.
 */
export const LOCALE_KEY = 'cura.locale';

/** Rôles qui peuvent choisir la darija. */
export const canChooseLocale = (role: StaffRole) => role === 'secretary';

// ─── Préférence (poste) ──────────────────────────────────────────────────────
const listeners = new Set<() => void>();
function readPreference(): Locale {
  try {
    const v = localStorage.getItem(LOCALE_KEY);
    return isLocale(v) ? v : 'fr';
  } catch {
    return 'fr';
  }
}
export function setLocalePreference(locale: Locale) {
  try {
    localStorage.setItem(LOCALE_KEY, locale);
  } catch {
    // Stockage indisponible : le choix vaut pour cette page.
  }
  listeners.forEach((l) => l());
}
export function useLocalePreference(): Locale {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    readPreference,
    () => 'fr',
  );
}

// ─── Langue effective ────────────────────────────────────────────────────────
let current: Locale = 'fr';
/** Langue affichée (hors composant : messages d'erreur). */
export const getLocale = (): Locale => current;

function apply(locale: Locale) {
  if (locale === current && document.documentElement.lang === (locale === 'ar' ? 'ar-MA' : 'fr')) return;
  current = locale;
  setDisplayLocale(locale);
  z.config(locale === 'ar' ? zodDarija() : zodFr());
  document.documentElement.lang = locale === 'ar' ? 'ar-MA' : 'fr';
  document.documentElement.dir = isRtl(locale) ? 'rtl' : 'ltr';
}

const LocaleContext = createContext<Locale>('fr');

/** Dernier fournisseur rendu : seul lui peut remettre le français en partant. */
let owner: symbol | null = null;

/**
 * Applique la langue (dates, validation, sens de lecture) AVANT le rendu des pages. Les pages sont
 * remontées à chaque changement de langue : tout est réécrit, rien ne reste dans l'ancienne langue.
 *  - Espace connecté (`role`) : darija pour les rôles qui peuvent la choisir, français sinon.
 *  - Pages publiques (connexion, erreur) : la langue choisie sur ce poste.
 *  - Lien d'un email patient : la langue du destinataire, transmise dans le lien.
 */
export function LocaleProvider({ role, locale: forced, children }: { role?: StaffRole; locale?: Locale; children: ReactNode }) {
  const preference = useLocalePreference();
  const [token] = useState(() => Symbol('locale'));
  // `locale` imposée : page ouverte depuis un email, dans la langue du patient (pas celle du poste).
  const locale: Locale = forced ?? (role === undefined || canChooseLocale(role) ? preference : 'fr');
  owner = token;
  apply(locale); // idempotent : avant le rendu des enfants, qui formatent déjà les dates.
  useEffect(
    () => () => {
      // La page suivante a déjà appliqué sa langue : ne pas l'écraser.
      if (owner === token) {
        owner = null;
        apply('fr');
      }
    },
    [token],
  );
  return (
    <LocaleContext.Provider value={locale}>
      <LocaleKey locale={locale}>{children}</LocaleKey>
    </LocaleContext.Provider>
  );
}
function LocaleKey({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <div key={locale} className="contents">
      {children}
    </div>
  );
}

export function useLocale(): Locale {
  return useContext(LocaleContext);
}

/** Textes d'une fonctionnalité dans les deux langues ; la darija a exactement la forme du français. */
export function localized<T>(fr: T, ar: NoInfer<T>): Record<Locale, T> {
  return { fr, ar };
}

/** Textes dans la langue affichée. */
export function useText<T>(text: Record<Locale, T>): T {
  return text[useLocale()];
}

/** Hors composant (message d'erreur, valeur par défaut). */
export const textNow = <T,>(text: Record<Locale, T>): T => text[current];
