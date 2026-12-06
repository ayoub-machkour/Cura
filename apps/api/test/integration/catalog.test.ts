/**
 * Référentiels : médecins et soins (motifs de consultation), toutes les routes, tous les rôles.
 * Pas de compte administrateur : les médecins viennent de l'installation (le titulaire) et de
 * l'équipe (remplaçants) ; le titulaire gère ses soins et les motifs communs du cabinet.
 */
import { randomUUID } from 'node:crypto';
import { addDays, localDate } from '@cura/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { as, createTestContext, login, PASSWORD, registerPatient, resetState, type Session, staffSession, type TestContext, titularSession } from './helpers';

let ctx: TestContext;
let titular: Session;
let doctorId: string;
let secretary: Session;
let patient: Session;

const UNKNOWN = '3f1c2a6e-8b4d-4c1a-9e2f-1a2b3c4d5e6f';
const typeBody = { code: 'consult', label: 'Consultation', durationMinutes: 20, colorHex: '#2563EB', defaultPriceCents: 25000 };

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  ({ session: titular, doctorId } = await titularSession(ctx));
  [secretary, patient] = await Promise.all([staffSession(ctx, 'secretary'), registerPatient(ctx.app)]);
});

const post = (url: string, s: Session, payload: object) => ctx.app.inject({ method: 'POST', url, headers: as(s), payload });
const get = (url: string, s?: Session) => ctx.app.inject({ method: 'GET', url, headers: s ? as(s) : {} });
const patch = (url: string, s: Session, payload: object) => ctx.app.inject({ method: 'PATCH', url, headers: as(s), payload });

/** Un autre médecin (non titulaire) inséré directement. */
async function otherDoctor(lastName = 'Tazi', active = true): Promise<string> {
  const { rows } = await ctx.c.pool.query<{ id: string }>(
    `INSERT INTO doctors (first_name, last_name, specialty, registration_number, timezone, is_active)
     VALUES ('Omar', $1, 'Pédiatrie', $2, 'Africa/Casablanca', $3) RETURNING id`,
    [lastName, `MED-${randomUUID().slice(0, 8)}`, active],
  );
  return rows[0]!.id;
}
/** Motif commun au cabinet (doctor_id NULL), tel qu'il en existe depuis l'installation. */
async function commonType(label: string): Promise<string> {
  const { rows } = await ctx.c.pool.query<{ id: string }>(
    `INSERT INTO appointment_types (code, label, duration_minutes, color_hex) VALUES ($1, $2, 20, '#2563EB') RETURNING id`,
    [`C_${randomUUID().slice(0, 8).toUpperCase()}`, label],
  );
  return rows[0]!.id;
}

describe('médecins', () => {
  it('pas de création de médecin hors installation et équipe : POST /doctors n’existe pas', async () => {
    const body = { firstName: 'Karim', lastName: 'Alaoui', specialty: 'Cardiologie', registrationNumber: 'MED-001', timezone: 'Africa/Casablanca' };
    expect((await post('/api/v1/doctors', titular, body)).statusCode).toBe(404);
  });

  it('GET /doctors : liste paginée des médecins actifs, accessible à tout utilisateur connecté ; 401 sans session', async () => {
    await otherDoctor('Médecin-A');
    await otherDoctor('Médecin-C', false);
    const page1 = await get('/api/v1/doctors?limit=1', patient);
    expect(page1.statusCode).toBe(200);
    expect(page1.json().page.hasMore).toBe(true);
    const page2 = await get(`/api/v1/doctors?limit=1&cursor=${page1.json().page.nextCursor}`, patient);
    expect(page2.json().page.hasMore).toBe(false);
    expect([...page1.json().data, ...page2.json().data].map((d: { lastName: string }) => d.lastName).sort()).toEqual(['Benali', 'Médecin-A']);
    expect((await get('/api/v1/doctors')).statusCode).toBe(401);
  });

  it('GET /doctors/:id : 200, puis 404 sur un id inconnu et 400 sur un id invalide', async () => {
    expect((await get(`/api/v1/doctors/${doctorId}`, patient)).json()).toMatchObject({ lastName: 'Benali', isTitular: true });
    expect((await get(`/api/v1/doctors/${UNKNOWN}`, patient)).statusCode).toBe(404);
    expect((await get('/api/v1/doctors/42', patient)).statusCode).toBe(400);
  });
});

describe('soins (appointment-types)', () => {
  it('POST 201 (médecin titulaire) : son soin, code normalisé, valeurs par défaut appliquées', async () => {
    const res = await post('/api/v1/appointment-types', titular, typeBody);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ code: 'CONSULT', bookableOnline: true, isActive: true, defaultPriceCents: 25000, doctorId });
  });

  it('POST sans code : généré à partir du nom (accents retirés), suffixé s’il est pris, SOIN pour un nom en arabe', async () => {
    const create = async (label: string, code?: string) => (await post('/api/v1/appointment-types', titular, { ...typeBody, code, label })).json();
    expect((await create('Détartrage complet')).code).toBe('DETARTRAGE_COMPLET');
    await create('Pose', 'POSE_DENTAIRE');
    expect((await create('Pose dentaire')).code).toBe('POSE_DENTAIRE_2');
    expect((await create('تنظيف الأسنان')).code).toBe('SOIN');
    expect((await create('فحص عام')).code).toBe('SOIN_2');
  });

  it('POST 409 sur un code existant, 400 sur une charge invalide, 403 pour le secrétariat', async () => {
    await post('/api/v1/appointment-types', titular, typeBody);
    const dup = await post('/api/v1/appointment-types', titular, { ...typeBody, label: 'Autre' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().code).toBe('CODE_TAKEN');
    expect((await post('/api/v1/appointment-types', titular, { ...typeBody, code: 'X2', label: '<b>gras</b>' })).statusCode).toBe(400);
    expect((await post('/api/v1/appointment-types', titular, { ...typeBody, code: 'X3', defaultPriceCents: -1 })).statusCode).toBe(400);
    expect((await post('/api/v1/appointment-types', secretary, { ...typeBody, code: 'X4' })).statusCode).toBe(403);
  });

  it('GET : le patient ne voit que les soins actifs réservables en ligne, le personnel voit tout', async () => {
    await post('/api/v1/appointment-types', titular, typeBody);
    await post('/api/v1/appointment-types', titular, { ...typeBody, code: 'DESK_ONLY', label: 'Au cabinet', bookableOnline: false });
    const inactive = (await post('/api/v1/appointment-types', titular, { ...typeBody, code: 'OLD', label: 'Ancien' })).json().id;
    await patch(`/api/v1/appointment-types/${inactive}`, titular, { isActive: false });

    const query = `/api/v1/appointment-types?doctorId=${doctorId}`;
    const forPatient = (await get(query, patient)).json().data.map((t: { code: string }) => t.code);
    const forStaff = (await get(query, secretary)).json().data.map((t: { code: string }) => t.code);
    expect(forPatient).toEqual(['CONSULT']);
    expect(forStaff.sort()).toEqual(['CONSULT', 'DESK_ONLY', 'OLD']);
  });

  it('pas deux soins actifs du même nom chez un médecin (le patient ne saurait lequel choisir)', async () => {
    await post('/api/v1/appointment-types', titular, typeBody);

    // Même nom (casse et espaces ignorés) chez le même médecin, ou déjà en motif commun : refusé.
    const own = await post('/api/v1/appointment-types', titular, { ...typeBody, code: 'C2', label: '  consultation ' });
    expect(own.statusCode).toBe(409);
    expect(own.json()).toMatchObject({ code: 'LABEL_TAKEN', message: expect.stringContaining('« consultation » est déjà proposé') });
    await commonType('Échographie');
    expect((await post('/api/v1/appointment-types', titular, { ...typeBody, code: 'C3', label: 'Échographie' })).statusCode).toBe(409);

    // Chez un autre médecin : permis (chacun son prix).
    const other = await otherDoctor();
    await ctx.c.pool.query(`INSERT INTO appointment_types (code, label, duration_minutes, color_hex, doctor_id) VALUES ('CTRL', 'Contrôle', 20, '#2563EB', $1)`, [other]);
    const controle = await post('/api/v1/appointment-types', titular, { ...typeBody, code: 'CTRL', label: 'Contrôle' });
    expect(controle.statusCode).toBe(201);

    // Renommer un soin en doublon : refusé ; un soin désactivé ne bloque plus le nom.
    expect((await patch(`/api/v1/appointment-types/${controle.json().id}`, titular, { label: 'CONSULTATION' })).statusCode).toBe(409);
    const first = (await get(`/api/v1/appointment-types?doctorId=${doctorId}`, titular)).json().data.find((t: { code: string }) => t.code === 'CONSULT').id;
    await patch(`/api/v1/appointment-types/${first}`, titular, { isActive: false });
    expect((await patch(`/api/v1/appointment-types/${controle.json().id}`, titular, { label: 'Consultation' })).statusCode).toBe(200);
    // Réactiver l'ancien : il ferait doublon.
    expect((await patch(`/api/v1/appointment-types/${first}`, titular, { isActive: true })).statusCode).toBe(409);
  });

  it('PATCH : 200 (titulaire), 400 si vide, 404 si inconnu, 403 pour le secrétariat', async () => {
    const id = (await post('/api/v1/appointment-types', titular, typeBody)).json().id;
    const ok = await patch(`/api/v1/appointment-types/${id}`, titular, { label: 'Consultation longue', durationMinutes: 40 });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ label: 'Consultation longue', durationMinutes: 40, code: 'CONSULT' });
    expect((await patch(`/api/v1/appointment-types/${id}`, titular, {})).statusCode).toBe(400);
    expect((await patch(`/api/v1/appointment-types/${UNKNOWN}`, titular, { label: 'Autre soin' })).statusCode).toBe(404);
    expect((await patch(`/api/v1/appointment-types/${id}`, secretary, { label: 'Autre soin' })).statusCode).toBe(403);
  });

  it('motifs communs du cabinet : le titulaire les modifie ; un remplaçant non (404)', async () => {
    const common = await commonType('Première consultation');
    const ok = await patch(`/api/v1/appointment-types/${common}`, titular, { defaultPriceCents: 30000 });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ doctorId: null, defaultPriceCents: 30000 });

    const today = localDate(new Date(), 'Africa/Casablanca');
    const email = `remplacant-${randomUUID().slice(0, 6)}@cabinet.ma`;
    const added = await post('/api/v1/team/replacements', titular, {
      firstName: 'Salma',
      lastName: 'Bennani',
      email,
      password: PASSWORD,
      specialty: 'Médecine générale',
      registrationNumber: `REP-${randomUUID().slice(0, 6)}`,
      startsOn: today,
      endsOn: addDays(today, 14),
    });
    expect(added.statusCode).toBe(201);
    const replacing = await login(ctx.app, email);
    expect((await patch(`/api/v1/appointment-types/${common}`, replacing, { defaultPriceCents: 1 })).statusCode).toBe(404);
  });
});
