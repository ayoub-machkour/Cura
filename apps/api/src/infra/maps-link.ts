/**
 * Position d'un lien de partage Google Maps (« maps.app.goo.gl/… », bouton Partager) : le lien court ne
 * contient pas la position, il redirige vers l'adresse complète qui, elle, la contient. On suit ces
 * redirections sans jamais lire la page, uniquement vers des domaines Google (pas de requête vers une
 * adresse choisie par l'utilisateur ailleurs), avec un délai court.
 */
import { type LatLng, parseLocation } from '@cura/shared';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const MAX_HOPS = 5;
const TIMEOUT_MS = 5_000;

/** Domaines de Google Maps et de ses liens courts ; google.com, google.co.ma, google.fr… */
const ALLOWED = /^(?:maps\.app\.goo\.gl|goo\.gl|share\.google|g\.co|consent\.google\.com|(?:www\.|maps\.)?google\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2}))$/i;

function allowed(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && ALLOWED.test(url.hostname) ? url : null;
  } catch {
    return null;
  }
}

export class MapsLinkResolver {
  constructor(private readonly fetchImpl: FetchLike = (url, init) => fetch(url, init)) {}

  /** null : lien étranger à Google Maps, injoignable, ou sans position à la fin des redirections. */
  async resolve(link: string): Promise<LatLng | null> {
    const direct = parseLocation(link);
    if (direct) return direct;
    let url = allowed(link.trim());
    for (let hop = 0; url && hop < MAX_HOPS; hop++) {
      let res: Response;
      try {
        res = await this.fetchImpl(url.href, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: { 'user-agent': 'Mozilla/5.0 (compatible; Cura)', 'accept-language': 'fr' },
        });
      } catch {
        return null;
      }
      void res.body?.cancel().catch(() => undefined);
      const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (!location) return null;
      let next: URL;
      try {
        next = new URL(location, url);
      } catch {
        return null;
      }
      // Page de consentement (cookies, en Europe) : la vraie adresse est dans « continue ».
      const target = next.hostname === 'consent.google.com' ? (next.searchParams.get('continue') ?? '') : next.href;
      const found = parseLocation(target);
      if (found) return found;
      url = allowed(target);
    }
    return null;
  }
}
