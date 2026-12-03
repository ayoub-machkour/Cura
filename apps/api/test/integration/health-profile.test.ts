/**
 * Profil santé : le patient (et le proche qui gère son dossier) ou le médecin renseigne
 * antécédents, traitements, allergies, antécédents familiaux, opérations, vaccins, habitudes
 * de vie et mesures. Accès, validation, traçabilité, invariants en base.
 */
import { addDays, LIMITS, localDate } from '@cura/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { as, createTestContext, login, PASSWORD, registerPatient, resetState, type Session, staffSession, type TestContext } from './helpers';

let ctx: TestContext;
let patient: Session;
let pid: string;

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  patient = await registerPatient(ctx.app, { firstName: 'Amina' });
  pid = patient.user.patientId!;
});

const base = (id: string) => `/api/v1/patients/${id}/health`;
const call = (s: Session | null, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  ctx.app.inject({ method, url, headers: s ? as(s) : {}, ...(payload ? { payload } : {}) });
const add = (s: Session, id: string, entry: object) => call(s, 'POST', `${base(id)}/entries`, entry);

const DIABETES = { kind: 'condition', label: 'Diabète de type 2', status: 'active', year: 2019, month: 3, detail: 'Suivi par HbA1c' };

describe('le patient remplit son profil santé', () => {
  it('chaque rubrique, avec ses champs propres ; tout est relu en une fois', async () => {
    expect((await call(patient, 'GET', base(pid))).json()).toEqual({
      patientId: pid,
      entries: [],
      lifestyle: { tobacco: null, alcohol: null, activity: null, updatedAt: null },
      measurements: [],
    });

    const created = await add(patient, pid, DIABETES);
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ ...DIABETES, relative: null, id: expect.any(String) });
    for (const e of [
      { kind: 'medication', label: 'Metformine 850 mg', detail: '2 fois par jour' },
      { kind: 'allergy', label: 'Pénicilline', detail: 'Urticaire' },
      { kind: 'family_history', label: 'Cancer du sein', relative: 'mother' },
      { kind: 'surgery', label: 'Appendicectomie', year: 2010 },
      { kind: 'vaccine', label: 'Tétanos', year: 2015 },
      { kind: 'vaccine', label: 'Tétanos', year: 2025 }, // rappel : le même vaccin plusieurs fois
    ]) {
      expect((await add(patient, pid, e)).statusCode).toBe(201);
    }
    expect((await call(patient, 'PUT', `${base(pid)}/lifestyle`, { tobacco: 'never', alcohol: 'occasional', activity: 'weekly_1_2' })).statusCode).toBe(200);
    expect((await call(patient, 'POST', `${base(pid)}/measurements`, { measuredOn: '2024-01-10', heightCm: 165, weightKg: 70.5 })).statusCode).toBe(201);
    expect((await call(patient, 'POST', `${base(pid)}/measurements`, { measuredOn: '2025-06-01', weightKg: 66 })).statusCode).toBe(201);

    const profile = (await call(patient, 'GET', base(pid))).json();
    expect(profile.entries.map((e: { kind: string }) => e.kind)).toEqual([
      'allergy',
      'condition',
      'family_history',
      'medication',
      'surgery',
      'vaccine',
      'vaccine',
    ]);
    expect(profile.lifestyle).toMatchObject({ tobacco: 'never', alcohol: 'occasional', activity: 'weekly_1_2', updatedAt: expect.any(String) });
    // Les plus récentes d'abord ; nombres décimaux (pas de texte) ; date sans fuseau.
    expect(profile.measurements).toMatchObject([
      { measuredOn: '2025-06-01', heightCm: null, weightKg: 66 },
      { measuredOn: '2024-01-10', heightCm: 165, weightKg: 70.5 },
    ]);
  });

  it('modifier un élément (l’état d’un antécédent évolue) ; sa rubrique ne change pas ; supprimer', async () => {
    const id = (await add(patient, pid, DIABETES)).json().id;
    const updated = await call(patient, 'PUT', `${base(pid)}/entries/${id}`, { ...DIABETES, status: 'remission' });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().status).toBe('remission');

    const moved = await call(patient, 'PUT', `${base(pid)}/entries/${id}`, { kind: 'allergy', label: 'Diabète' });
    expect(moved.statusCode).toBe(422);
    expect(moved.json().code).toBe('HEALTH_KIND_IMMUTABLE');

    expect((await call(patient, 'DELETE', `${base(pid)}/entries/${id}`)).statusCode).toBe(204);
    expect((await call(patient, 'DELETE', `${base(pid)}/entries/${id}`)).statusCode).toBe(404);
    expect((await call(patient, 'GET', base(pid))).json().entries).toEqual([]);
  });

  it('supprimer une mesure saisie par erreur', async () => {
    const m = (await call(patient, 'POST', `${base(pid)}/measurements`, { measuredOn: '2024-01-10', weightKg: 700 / 10 })).json();
    expect((await call(patient, 'DELETE', `${base(pid)}/measurements/${m.id}`)).statusCode).toBe(204);
    expect((await call(patient, 'DELETE', `${base(pid)}/measurements/${m.id}`)).statusCode).toBe(404);
  });

  it('chaque modification est tracée par rubrique (jamais la valeur) ; un envoi identique des habitudes ne trace rien', async () => {
    const id = (await add(patient, pid, DIABETES)).json().id;
    await call(patient, 'DELETE', `${base(pid)}/entries/${id}`);
    await call(patient, 'PUT', `${base(pid)}/lifestyle`, { tobacco: 'current' });
    await call(patient, 'PUT', `${base(pid)}/lifestyle`, { tobacco: 'current' });
    await call(patient, 'POST', `${base(pid)}/measurements`, { measuredOn: '2024-01-10', heightCm: 165 });
    const { rows } = await ctx.c.pool.query(`SELECT fields, actor_role FROM patient_medical_profile_changes WHERE patient_id = $1 ORDER BY id`, [pid]);
    expect(rows.map((r) => r.fields)).toEqual([['health.condition'], ['health.condition'], ['lifestyle.tobacco'], ['measurements']]);
    expect(rows.every((r) => r.actor_role === 'patient')).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('Diabète');
  });
});

describe('accès', () => {
  it('le parent gère le profil de son enfant ; un autre patient ne voit rien (404), même avec l’identifiant d’un élément', async () => {
    const child = (
      await call(patient, 'POST', '/api/v1/me/family', { firstName: 'Adam', lastName: 'Amrani', birthDate: '2019-09-02', relationship: 'child' })
    ).json().patient.id;
    const entry = (await add(patient, child, { kind: 'vaccine', label: 'ROR', year: 2020 })).json();
    expect(entry.id).toBeTruthy();

    const stranger = await registerPatient(ctx.app);
    expect((await call(stranger, 'GET', base(child))).statusCode).toBe(404);
    expect((await add(stranger, child, DIABETES)).statusCode).toBe(404);
    // L'élément d'un autre dossier, adressé via SON propre dossier : introuvable.
    expect((await call(stranger, 'DELETE', `${base(stranger.user.patientId!)}/entries/${entry.id}`)).statusCode).toBe(404);
    expect((await call(patient, 'GET', base(child))).json().entries).toHaveLength(1);
  });

  it('le médecin lit et complète ; le stagiaire lit seulement ; secrétariat et admin : jamais', async () => {
    await add(patient, pid, DIABETES);
    // Le premier médecin créé devient le titulaire ; le stagiaire reçoit un accès daté.
    const admin = await staffSession(ctx, 'admin');
    const tz = 'Africa/Casablanca';
    const doctorId = (
      await call(admin, 'POST', '/api/v1/doctors', { firstName: 'Karim', lastName: 'Benali', specialty: 'Médecine générale', registrationNumber: 'TIT-001', timezone: tz })
    ).json().id;
    const doctor = await staffSession(ctx, 'doctor', doctorId);
    expect((await call(doctor, 'GET', base(pid))).json().entries).toHaveLength(1);
    expect((await add(doctor, pid, { kind: 'allergy', label: 'Aspirine' })).statusCode).toBe(201);

    const today = localDate(new Date(), tz);
    const created = await call(admin, 'POST', '/api/v1/team/interns', {
      firstName: 'Yassine', lastName: 'Idrissi', email: 'yassine@cabinet.ma', password: PASSWORD, startsOn: today, endsOn: addDays(today, 30),
    });
    expect(created.statusCode).toBe(201);
    const intern = await login(ctx.app, 'yassine@cabinet.ma');
    expect((await call(intern, 'GET', base(pid))).statusCode).toBe(200);
    expect((await add(intern, pid, { kind: 'allergy', label: 'Iode' })).statusCode).toBe(403);

    for (const role of ['secretary', 'admin'] as const) {
      const staff = await staffSession(ctx, role);
      const read = await call(staff, 'GET', base(pid));
      expect(read.statusCode).toBe(403);
      expect(read.body).not.toContain('Diabète');
      expect((await add(staff, pid, DIABETES)).statusCode).toBe(403);
      expect((await call(staff, 'PUT', `${base(pid)}/lifestyle`, { tobacco: 'never' })).statusCode).toBe(403);
    }
    expect((await call(null, 'GET', base(pid))).statusCode).toBe(401);
  });
});

describe('validation (Zod) et invariants (PostgreSQL)', () => {
  it.each([
    ['antécédent sans état', { kind: 'condition', label: 'Asthme' }],
    ['antécédent familial sans parent', { kind: 'family_history', label: 'Diabète' }],
    ['état sur une allergie', { kind: 'allergy', label: 'Lait', status: 'active' }],
    ['mois sans année', { kind: 'surgery', label: 'Genou', month: 5 }],
    ['année future', { kind: 'vaccine', label: 'Grippe', year: new Date().getUTCFullYear() + 1 }],
    ['libellé HTML', { kind: 'allergy', label: '<img src=x onerror=alert(1)>' }],
    ['sorte inconnue', { kind: 'other', label: 'x' }],
  ])('400 : %s', async (_label, entry) => {
    expect((await add(patient, pid, entry)).statusCode).toBe(400);
  });

  it('mesures : 400 sans valeur, hors bornes, ou plus d’une décimale', async () => {
    for (const m of [{ measuredOn: '2024-01-01' }, { measuredOn: '2024-01-01', heightCm: 300 }, { measuredOn: '2024-01-01', weightKg: 70.25 }]) {
      expect((await call(patient, 'POST', `${base(pid)}/measurements`, m)).statusCode).toBe(400);
    }
  });

  it(`au plus ${LIMITS.healthEntriesPerKind} éléments par rubrique → 422`, async () => {
    await ctx.c.pool.query(
      `INSERT INTO health_entries (patient_id, kind, label) SELECT $1, 'allergy', 'Allergie ' || g FROM generate_series(1, $2) g`,
      [pid, LIMITS.healthEntriesPerKind],
    );
    const res = await add(patient, pid, { kind: 'allergy', label: 'Une de trop' });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe('HEALTH_LIMIT');
    expect((await add(patient, pid, { kind: 'vaccine', label: 'Autre rubrique' })).statusCode).toBe(201);
  });

  it('la base refuse aussi un élément incohérent écrit en contournant l’API', async () => {
    const insert = (cols: string, values: string) =>
      ctx.c.pool.query(`INSERT INTO health_entries (patient_id, ${cols}) VALUES ($1, ${values})`, [pid]);
    await expect(insert('kind, label', `'condition', 'Asthme'`)).rejects.toMatchObject({ constraint: 'ck_health_entries_status' });
    await expect(insert('kind, label', `'family_history', 'Diabète'`)).rejects.toMatchObject({ constraint: 'ck_health_entries_relative' });
    await expect(insert('kind, label, month', `'surgery', 'Genou', 5`)).rejects.toMatchObject({ constraint: 'ck_health_entries_month_needs_year' });
    await expect(insert('kind, label', `'allergy', ' espaces '`)).rejects.toMatchObject({ constraint: 'ck_health_entries_label' });
    await expect(insert('kind, label', `'allergy', '<b>x</b>'`)).rejects.toMatchObject({ code: '23514' });
    await expect(
      ctx.c.pool.query(`INSERT INTO patient_measurements (patient_id, measured_on) VALUES ($1, '2024-01-01')`, [pid]),
    ).rejects.toMatchObject({ constraint: 'ck_measurements_something' });
  });

  it('les valeurs de santé ne sont jamais écrites dans les logs', async () => {
    const lines: string[] = [];
    const service = ctx.c.services.healthProfile as unknown as { deps: { logger: { info: (o: unknown, m?: string) => void } } };
    const original = service.deps.logger.info;
    service.deps.logger.info = (obj, msg) => lines.push(JSON.stringify(obj) + (msg ?? ''));
    try {
      await add(patient, pid, DIABETES);
      await call(patient, 'PUT', `${base(pid)}/lifestyle`, { tobacco: 'current' });
    } finally {
      service.deps.logger.info = original;
    }
    const joined = lines.join('\n');
    expect(joined).toContain('health.entry_added');
    for (const secret of ['Diabète', 'HbA1c', 'current']) expect(joined).not.toContain(secret);
  });
});
