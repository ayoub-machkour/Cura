/**
 * Itinéraire vers le cabinet : simples liens qui ouvrent Google Maps ou Waze (déjà installés sur le
 * téléphone) en mode navigation. Aucun service payant, aucune clé, aucune position du patient.
 */
export interface LatLng {
  latitude: number;
  longitude: number;
}

const coords = (p: LatLng) =>
  `${p.latitude.toFixed(6)},${p.longitude.toFixed(6)}`;

export function directionsLinks(p: LatLng): {
  googleMaps: string;
  waze: string;
} {
  return {
    googleMaps: `https://www.google.com/maps/dir/?api=1&destination=${coords(p)}`,
    waze: `https://waze.com/ul?ll=${coords(p)}&navigate=yes`,
  };
}

/** Lien pour vérifier un point sur la carte (sans navigation). */
export const mapLink = (p: LatLng) =>
  `https://www.google.com/maps/search/?api=1&query=${coords(p)}`;

const NUMBER = String.raw`(-?\d{1,3}(?:\.\d+)?)`;
/** Formats reconnus, du plus précis au plus général. */
const PATTERNS: readonly RegExp[] = [
  // Repère exact d'un lieu dans un lien Google Maps : …!3d33.5731!4d-7.5898…
  new RegExp(String.raw`!3d${NUMBER}!4d${NUMBER}`),
  // Paramètres : ?q=33.57,-7.58 · query= · destination= · ll= (Waze)
  new RegExp(
    String.raw`[?&](?:q|query|destination|ll)=${NUMBER}(?:,|%2C)\s*${NUMBER}`,
    "i",
  ),
  // Centre de la carte : …/@33.5731,-7.5898,17z
  new RegExp(String.raw`@${NUMBER},${NUMBER}`),
  // Coordonnées tapées : « 33.5731, -7.5898 »
  new RegExp(String.raw`^\s*${NUMBER}\s*[,;\s]\s*${NUMBER}\s*$`),
];

/**
 * Position lue dans un lien Google Maps / Waze collé, ou dans des coordonnées tapées.
 * null si rien d'exploitable (ex. lien court « maps.app.goo.gl », à ouvrir puis recopier).
 */
export function parseLocation(text: string): LatLng | null {
  for (const pattern of PATTERNS) {
    const m = pattern.exec(text.trim());
    if (!m) continue;
    const latitude = Number(m[1]);
    const longitude = Number(m[2]);
    if (
      Number.isFinite(latitude) &&
      Number.isFinite(longitude) &&
      Math.abs(latitude) <= 90 &&
      Math.abs(longitude) <= 180
    ) {
      return {
        latitude: Math.round(latitude * 1e6) / 1e6,
        longitude: Math.round(longitude * 1e6) / 1e6,
      };
    }
  }
  return null;
}
