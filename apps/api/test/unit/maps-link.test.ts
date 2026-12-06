/**
 * Lien de partage Google Maps : suivi des redirections jusqu'à la position, uniquement chez Google,
 * jamais la page elle-même, et rien si le lien est étranger ou injoignable.
 */
import { describe, expect, it, vi } from 'vitest';
import { type FetchLike, MapsLinkResolver } from '../../src/infra/maps-link';

const SHORT = 'https://maps.app.goo.gl/SUj25bEKGdRrr2oR7';
const FULL =
  'https://www.google.com/maps/place/Cabinet/@30.4206301,-9.5589714,19.13z/data=!4m6!3m5!1s0x0:0x0!8m2!3d30.4209141!4d-9.5591199!16s?entry=tts';
const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });

function fakeFetch(routes: Record<string, () => Response>) {
  return vi.fn<FetchLike>(async (url) => {
    const route = routes[url];
    if (!route) throw new Error(`requête inattendue : ${url}`);
    return route();
  });
}

describe('lien de partage Google Maps', () => {
  it('lien court : la redirection donne le repère exact du lieu (pas le centre de la carte)', async () => {
    const fetch = fakeFetch({ [SHORT]: () => redirect(FULL) });
    expect(await new MapsLinkResolver(fetch).resolve(` ${SHORT} `)).toEqual({ latitude: 30.420914, longitude: -9.55912 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]![1]).toMatchObject({ redirect: 'manual' });
  });

  it('plusieurs redirections, page de consentement comprise ; « Partager ma position » (?q=)', async () => {
    const consent = `https://consent.google.com/m?continue=${encodeURIComponent('https://www.google.com/maps?q=30.420792,-9.558513')}`;
    const fetch = fakeFetch({ [SHORT]: () => redirect('https://goo.gl/maps/abc'), 'https://goo.gl/maps/abc': () => redirect(consent) });
    expect(await new MapsLinkResolver(fetch).resolve(SHORT)).toEqual({ latitude: 30.420792, longitude: -9.558513 });
  });

  it('lien complet ou coordonnées : lus directement, sans aucune requête', async () => {
    const fetch = fakeFetch({});
    const resolver = new MapsLinkResolver(fetch);
    expect(await resolver.resolve(FULL)).toEqual({ latitude: 30.420914, longitude: -9.55912 });
    expect(await resolver.resolve('30.420792, -9.558513')).toEqual({ latitude: 30.420792, longitude: -9.558513 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('jamais en dehors de Google : adresse étrangère, http, port, ou redirection vers ailleurs', async () => {
    const fetch = fakeFetch({ [SHORT]: () => redirect('https://exemple.ma/maps?x=1') });
    const resolver = new MapsLinkResolver(fetch);
    for (const link of [
      'https://exemple.ma/maps.app.goo.gl/x',
      'http://maps.app.goo.gl/x',
      'https://maps.app.goo.gl:8443/x',
      'https://maps.app.goo.gl.exemple.ma/x',
      'https://user@maps.app.goo.gl/x',
      'http://169.254.169.254/latest',
      'pas un lien',
    ]) {
      expect(await resolver.resolve(link)).toBeNull();
    }
    expect(await resolver.resolve(SHORT)).toBeNull();
    expect(fetch.mock.calls.map((c) => c[0])).toEqual([SHORT]);
  });

  it('injoignable, page sans redirection, ou boucle de redirections : rien', async () => {
    expect(await new MapsLinkResolver(fakeFetch({})).resolve(SHORT)).toBeNull();
    expect(await new MapsLinkResolver(fakeFetch({ [SHORT]: () => new Response('<html>', { status: 200 }) })).resolve(SHORT)).toBeNull();
    const loop = fakeFetch({ [SHORT]: () => redirect(SHORT) });
    expect(await new MapsLinkResolver(loop).resolve(SHORT)).toBeNull();
    expect(loop).toHaveBeenCalledTimes(5);
  });
});
