/**
 * Profil public du médecin et de son cabinet : lisible sans compte, modifiable seulement par le
 * médecin concerné ou l'administrateur, validé (texte sans HTML, années cohérentes, position complète).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MapsLinkResolver } from '../../src/infra/maps-link';
import { as, createTestContext, resetState, seedDoctor, type Session, staffSession, type TestContext } from './helpers';

let ctx: TestContext;
let doctorId: string;
let doctor: Session;

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  doctorId = await seedDoctor(ctx.c.pool);
  doctor = await staffSession(ctx, 'doctor', doctorId);
});

const PROFILE = {
  bio: 'Médecin généraliste, suivi des maladies chroniques et des enfants.',
  languages: ['ar', 'fr', 'ber'],
  insurances: ['cnops', 'cnss'],
  credentials: [
    { kind: 'diploma', title: 'Doctorat en médecine', institution: 'Faculté de médecine de Rabat', startYear: 2008, endYear: null },
    { kind: 'experience', title: 'Médecin urgentiste', institution: 'CHU Ibn Rochd', startYear: 2009, endYear: 2014 },
  ],
  cabinet: {
    address: '12 boulevard Zerktouni, 3e étage',
    city: 'Casablanca',
    accessInfo: 'Porte de gauche, ascenseur',
    phone: '+212522123456',
    location: { latitude: 33.573109, longitude: -7.589843 },
  },
};

const read = (id = doctorId) => ctx.app.inject({ method: 'GET', url: `/api/v1/public/doctors/${id}/profile` });
const save = (s: Session | null, body: unknown, id = doctorId) =>
  ctx.app.inject({ method: 'PUT', url: `/api/v1/doctors/${id}/profile`, headers: s ? as(s) : {}, payload: body as object });

describe('profil du médecin', () => {
  it('jamais rempli : profil vide lisible sans compte (nom et spécialité seulement)', async () => {
    const res = await read();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      doctorId,
      firstName: 'Karim',
      lastName: 'Alaoui',
      specialty: 'Médecine générale',
      bio: null,
      languages: [],
      insurances: [],
      credentials: [],
      cabinet: { address: null, city: null, accessInfo: null, phone: null, location: null },
      updatedAt: null,
    });
  });

  it('le médecin remplit son profil ; relu tel quel (ordre du parcours, position exacte) ; une nouvelle version remplace l’ancienne', async () => {
    const saved = await save(doctor, PROFILE);
    expect(saved.statusCode).toBe(200);
    const body = (await read()).json();
    expect(body).toMatchObject({ ...PROFILE, updatedAt: expect.any(String) });
    expect(body.credentials.map((c: { title: string }) => c.title)).toEqual(['Doctorat en médecine', 'Médecin urgentiste']);

    const shorter = { ...PROFILE, credentials: [PROFILE.credentials[1]], cabinet: { ...PROFILE.cabinet, location: null, accessInfo: '' } };
    expect((await save(doctor, shorter)).statusCode).toBe(200);
    const after = (await read()).json();
    expect(after.credentials).toHaveLength(1);
    expect(after.cabinet).toMatchObject({ location: null, accessInfo: null });
  });

  it('qui peut modifier : le médecin concerné et l’administrateur ; jamais un confrère, le secrétariat ni sans session', async () => {
    expect((await save(await staffSession(ctx, 'admin'), PROFILE)).statusCode).toBe(200);
    const colleague = await staffSession(ctx, 'doctor', await seedDoctor(ctx.c.pool));
    expect((await save(colleague, PROFILE)).statusCode).toBe(403);
    expect((await save(await staffSession(ctx, 'secretary'), PROFILE)).statusCode).toBe(403);
    expect((await save(null, PROFILE)).statusCode).toBe(401);
  });

  it('validation : HTML, années incohérentes ou futures, textes sans mots, liens, langue inconnue, position incomplète, trop d’éléments → 400, rien d’enregistré', async () => {
    const invalid = [
      { ...PROFILE, bio: '<script>alert(1)</script>' },
      { ...PROFILE, credentials: [{ ...PROFILE.credentials[1], startYear: 2014, endYear: 2009 }] },
      { ...PROFILE, languages: ['xx'] },
      { ...PROFILE, cabinet: { ...PROFILE.cabinet, location: { latitude: 33.5 } } },
      { ...PROFILE, cabinet: { ...PROFILE.cabinet, location: { latitude: 133.5, longitude: -7.5 } } },
      { ...PROFILE, cabinet: { ...PROFILE.cabinet, phone: '0612' } },
      { ...PROFILE, credentials: Array.from({ length: 21 }, () => PROFILE.credentials[0]) },
      { ...PROFILE, rating: 5 },
      // Années futures ou absurdes, textes sans mots, liens (publicité) : refusés par le serveur aussi.
      { ...PROFILE, credentials: [{ ...PROFILE.credentials[1], startYear: 2080, endYear: 2099 }] },
      { ...PROFILE, credentials: [{ ...PROFILE.credentials[0], startYear: 1111 }] },
      { ...PROFILE, credentials: [{ ...PROFILE.credentials[1], title: '9999' }] },
      { ...PROFILE, bio: 'Prenez rendez-vous sur www.mon-cabinet.ma' },
      { ...PROFILE, cabinet: { ...PROFILE.cabinet, city: '75000' } },
    ];
    for (const body of invalid) expect((await save(doctor, body)).statusCode).toBe(400);
    expect((await read()).json().updatedAt).toBeNull();
  });

  it('médecin inconnu ou désactivé : 404', async () => {
    expect((await read('11111111-1111-4111-8111-111111111111')).statusCode).toBe(404);
    await ctx.c.pool.query(`UPDATE doctors SET is_active = false WHERE id = $1`, [doctorId]);
    expect((await read()).statusCode).toBe(404);
  });
});

describe('position depuis un lien Google Maps', () => {
  const link = (s: Session | null, url: string, context = ctx) =>
    context.app.inject({ method: 'POST', url: '/api/v1/doctors/location-from-link', headers: s ? as(s) : {}, payload: { url } });

  it('le médecin colle le lien court du bouton Partager : position exacte ; réservé au médecin et à l’admin', async () => {
    const short = 'https://maps.app.goo.gl/SUj25bEKGdRrr2oR7';
    const withMaps = await createTestContext(
      {},
      {
        mapsLinks: new MapsLinkResolver(async (url) =>
          url === short
            ? new Response(null, { status: 302, headers: { location: 'https://www.google.com/maps/place/X/@30.42,-9.55,17z/data=!3d30.4209141!4d-9.5591199' } })
            : Response.error(),
        ),
      },
    );
    try {
      await resetState(withMaps);
      const id = await seedDoctor(withMaps.c.pool);
      const res = await link(await staffSession(withMaps, 'doctor', id), short, withMaps);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ location: { latitude: 30.420914, longitude: -9.55912 } });
      expect((await link(await staffSession(withMaps, 'secretary'), short, withMaps)).statusCode).toBe(403);
      expect((await link(null, short, withMaps)).statusCode).toBe(401);
    } finally {
      await withMaps.close();
    }
  });

  it('lien sans position ou injoignable : null (le médecin colle alors les coordonnées)', async () => {
    const res = await link(doctor, 'https://maps.app.goo.gl/introuvable');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ location: null });
  });
});
