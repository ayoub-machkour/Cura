/**
 * Saisie de téléphone tolérante : le cabinet tape « 06 12 34 56 78 », l'API attend l'E.164 (+212612345678).
 * La validation reste celle du schéma partagé (PhoneE164) : ici on ne fait que normaliser la saisie.
 */
export const DEFAULT_COUNTRY_CODE = "212";

export function normalizePhone(
  raw: string,
  countryCode = DEFAULT_COUNTRY_CODE,
): string {
  const compact = raw.replace(/[\s.\-()]/g, "");
  if (compact === "") return "";
  if (compact.startsWith("+")) return compact;
  if (compact.startsWith("00")) return `+${compact.slice(2)}`;
  if (compact.startsWith("0")) return `+${countryCode}${compact.slice(1)}`;
  return compact;
}

/** Affichage lisible d'un numéro marocain : +212 6 12 34 56 78 ; les autres pays restent tels quels. */
export function formatPhone(e164: string): string {
  const m = /^\+212(\d)(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(e164);
  return m ? `+212 ${m.slice(1).join(" ")}` : e164;
}
