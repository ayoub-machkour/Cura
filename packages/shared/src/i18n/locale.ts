/**
 * Langues de l'interface : français (par défaut) et darija marocaine écrite en lettres arabes.
 * La darija s'affiche de droite à gauche ; les chiffres restent les chiffres « latins » (0-9),
 * comme partout au Maroc (téléphone, prix, heures).
 */
export const LOCALES = ["fr", "ar"] as const;
export type Locale = (typeof LOCALES)[number];

export const isLocale = (value: unknown): value is Locale =>
  value === "fr" || value === "ar";
export const isRtl = (locale: Locale) => locale === "ar";

/** Chaque langue écrite dans sa propre langue : on la reconnaît même sans lire l'autre. */
export const LOCALE_NAMES: Record<Locale, string> = {
  fr: "Français",
  ar: "الدارجة",
};

/** Langue des dates et heures affichées (Intl) : « 4 décembre 2026 » ou « 4 دجنبر 2026 ». */
export const INTL_LOCALE: Record<Locale, string> = { fr: "fr-FR", ar: "ar-MA" };

/**
 * Langue d'affichage courante des formats partagés (dates, durées, notifications).
 * Réglée par l'application ou le site au choix de l'utilisateur ; le serveur ne la change jamais
 * (emails en français).
 */
let displayLocale: Locale = "fr";
export const setDisplayLocale = (locale: Locale) => {
  displayLocale = locale;
};
export const getDisplayLocale = (): Locale => displayLocale;

/**
 * Accord du nom avec un nombre en darija : 1 et 11 ou plus au singulier (« 15 دقيقة »),
 * 2 à 10 au pluriel (« 5 دقايق »).
 */
export const arCount = (n: number, singular: string, plural: string) =>
  n >= 2 && n <= 10 ? plural : singular;
