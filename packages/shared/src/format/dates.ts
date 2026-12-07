import {
  arCount,
  getDisplayLocale,
  INTL_LOCALE,
  type Locale,
} from "../i18n/locale";

/**
 * Dates et heures : toujours affichées dans le FUSEAU DU CABINET (celui du médecin),
 * jamais celui du poste, un poste mal réglé ne doit pas décaler l'agenda.
 */
const cache = new Map<string, Intl.DateTimeFormat>();
/** Calculs (dates locales, minuit) : toujours en fr-FR. Affichage : `locale`, langue de l'utilisateur. */
function formatter(
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
  locale = "fr-FR",
): Intl.DateTimeFormat {
  const key = locale + timeZone + JSON.stringify(options);
  let f = cache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { timeZone, ...options });
    cache.set(key, f);
  }
  return f;
}
const display = (tz: string, options: Intl.DateTimeFormatOptions) =>
  formatter(tz, options, INTL_LOCALE[getDisplayLocale()]);
// Marques de direction (U+200E/U+200F) qu'ICU glisse dans les dates arabes : inutiles dans
// une interface déjà orientée, et gênantes pour comparer ou copier.
const DIRECTION_MARKS = new RegExp(
  `[${String.fromCharCode(0x200e, 0x200f)}]`,
  "g",
);
const clean = (s: string) => s.replace(DIRECTION_MARKS, "");

/** Format libre, dans la langue de l'utilisateur (en-têtes d'agenda, etc.). */
export const formatDate = (
  iso: string | Date,
  tz: string,
  options: Intl.DateTimeFormatOptions,
) => clean(display(tz, options).format(new Date(iso)));

export const formatTime = (iso: string | Date, tz: string) =>
  clean(
    display(tz, { hour: "2-digit", minute: "2-digit" }).format(new Date(iso)),
  );

export const formatDayLong = (iso: string | Date, tz: string) =>
  clean(
    display(tz, {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(new Date(iso)),
  );

export const formatDateShort = (iso: string | Date, tz: string) =>
  clean(
    display(tz, { day: "2-digit", month: "2-digit", year: "numeric" }).format(
      new Date(iso),
    ),
  );

/** Date de naissance (sans heure ni fuseau) : « 12/04/1990 ». */
export const formatBirthDate = (isoDate: string) => {
  const [y, m, d] = isoDate.split("-");
  return `${d}/${m}/${y}`;
};

export function ageFrom(isoDate: string, now = new Date()): number {
  const [y, m, d] = isoDate.split("-").map(Number) as [number, number, number];
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d))
    age--;
  return age;
}

/** « 5 min », « 1 h 20 » (« 5 دقايق », « 1 ساعة و 20 ») : durée lisible depuis un instant. */
export function durationSince(iso: string, now = new Date()): string {
  const minutes = Math.max(
    0,
    Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000),
  );
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (getDisplayLocale() === "ar") {
    if (minutes < 60) return `${minutes} ${arCount(minutes, "دقيقة", "دقايق")}`;
    const hours = `${h} ${arCount(h, "ساعة", "سوايع")}`;
    return m === 0 ? hours : `${hours} و ${m}`;
  }
  if (minutes < 60) return `${minutes} min`;
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, "0")}`;
}

/** Date calendaire locale (YYYY-MM-DD) d'un instant dans un fuseau. */
export function localDate(instant: Date, tz: string): string {
  const parts = formatter(tz, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * Instant UTC correspondant à minuit (début de journée) d'une date locale dans un fuseau.
 * Gère les changements d'heure : on corrige l'écart réel du fuseau à cet instant.
 */
export function startOfLocalDay(date: string, tz: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  const offset = (t: number) => {
    const p = formatter(tz, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(t));
    const v = (type: string) => Number(p.find((x) => x.type === type)!.value);
    return (
      Date.UTC(
        v("year"),
        v("month") - 1,
        v("day"),
        v("hour"),
        v("minute"),
        v("second"),
      ) - t
    );
  };
  const first = guess - offset(guess);
  return new Date(guess - offset(first));
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Prix en centimes → « 250,00 MAD » ; en darija « 250 درهم » (centimes seulement s'il y en a).
 * En darija : chiffres latins sans séparateur de milliers ni symbole latin, pour que la phrase
 * arabe se lise dans le bon ordre (un « MAD » au milieu du texte arabe mélange l'affichage).
 */
export const formatPrice = (
  cents: number,
  currency = "MAD",
  locale: Locale = getDisplayLocale(),
) => {
  if (locale === "ar" && currency === "MAD") {
    const whole = cents % 100 === 0;
    const amount = new Intl.NumberFormat("fr-MA", {
      useGrouping: false,
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(cents / 100);
    return `${amount} درهم`;
  }
  return clean(
    new Intl.NumberFormat(locale === "ar" ? "ar-MA" : "fr-MA", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
    }).format(cents / 100),
  );
};

/**
 * Saisie française d'une date (« 12/04/1990 », « 12-04-1990 », « 12.04.1990 ») → « 1990-04-12 ».
 * Une saisie incomplète ou impossible (31/02) est renvoyée telle quelle : le schéma partagé
 * (BirthDate) la refusera avec un message clair, sans « correction » silencieuse.
 */
export function frDateToIso(text: string): string {
  const m = /^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\s*$/.exec(text);
  if (!m) return text.trim();
  const [, d, mo, y] = m as unknown as [string, string, string, string];
  const iso = `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === iso
    ? iso
    : text.trim();
}

/**
 * Masque de saisie d'une date pendant la frappe : seuls les chiffres comptent et les « / » sont
 * ajoutés automatiquement (« 30032002 » → « 30/03/2002 », « 300 » → « 30/0 »).
 * Effacer reste naturel : on ne recolle jamais une barre après le dernier chiffre tapé.
 */
export function maskDateInput(text: string): string {
  const d = text.replace(/\D/g, "").slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}
