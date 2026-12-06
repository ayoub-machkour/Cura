/**
 * Inscription libre (sans code) puis rapprochement avec le dossier historique par le secrétariat.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { COOKIE } from '../../src/http/cookies';
import {
  as,
  cookiesOf,
  createTestContext,
  PASSWORD,
  registerPatient,
  resetState,
  seedAppointmentType,
  seedDoctor,
  seedSlots,
  type Session,
  staffSession,
  type TestContext,
  tomorrowAt10,
} from './helpers';

let ctx: TestContext;
let secretary: Session;
let doctorId: string;
let typeId: string;

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  secretary = await staffSession(ctx, 'secretary');
  doctorId = await seedDoctor(ctx.c.pool);
  typeId = await seedAppointmentType(ctx.c.pool);
});

const IDENTITY = { firstName: 'Fatima', lastName: 'Zahra', birthDate: '1958-04-12' };

/** Dossier historique créé au guichet, avec une visite passée et un profil médical. */
async function historicalRecord(nationalId = 'BK123456'): Promise<string> {
  const created = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/patients',
    headers: as(secretary),
    payload: { ...IDENTITY, phone: '+212600000777', nationalId },
  });
  if (created.statusCode !== 201) throw new Error(`fixture: création du dossier → ${created.statusCode} ${created.body}`);
  const id: string = created.json().id;
  await ctx.c.pool.query(
    `INSERT INTO appointments (doctor_id, patient_id, appointment_type_id, is_walk_in, starts_at, ends_at, source, idempotency_key,
                               status, checked_in_at, consultation_started_at, completed_at)
     VALUES ($1, $2, $3, true, now() - interval '60 days', now() - interval '60 days' + interval '20 minutes', 'desk', gen_random_uuid(),
             'completed', now() - interval '60 days', now() - interval '60 days', now() - interval '60 days' + interval '20 minutes')`,
    [doctorId, id, typeId],
  );
  await ctx.c.pool.query(`INSERT INTO patient_medical_profiles (patient_id, blood_type) VALUES ($1, 'O+')`, [id]);
  await ctx.c.pool.query(`INSERT INTO health_entries (patient_id, kind, label) VALUES ($1, 'allergy', 'Pénicilline')`, [id]);
  await ctx.c.pool.query(`INSERT INTO patient_lifestyle (patient_id, tobacco) VALUES ($1, 'never')`, [id]);
  return id;
}

const pending = () => ctx.app.inject({ method: 'GET', url: '/api/v1/patient-link-requests', headers: as(secretary) });
const approve = (id: string) => ctx.app.inject({ method: 'POST', url: `/api/v1/patient-link-requests/${id}/approve`, headers: as(secretary) });

describe('inscription libre : aucun code, détection automatique', () => {
  it('la réponse d’inscription est identique qu’un dossier existe ou non (aucune fuite)', async () => {
    await historicalRecord();
    const known = await registerPatient(ctx.app, { ...IDENTITY });
    const unknown = await registerPatient(ctx.app, { firstName: 'Inconnu', lastName: 'Nouveau', birthDate: '1990-01-01' });
    expect(Object.keys(known.user).sort()).toEqual(Object.keys(unknown.user).sort());
    expect(known.user.patientId).not.toBeNull();

    const list = (await pending()).json();
    expect(list.data).toHaveLength(1);
    expect(list.data[0]).toMatchObject({ reason: 'auto_match', sourceHasAccount: true, source: { id: known.user.patientId }, target: { firstName: 'Fatima' } });
  });

  it('casse différente : toujours détecté ; personne différente : pas de demande', async () => {
    await historicalRecord();
    await registerPatient(ctx.app, { firstName: 'FATIMA', lastName: 'zahra', birthDate: IDENTITY.birthDate });
    await registerPatient(ctx.app, { firstName: 'Fatima', lastName: 'Zahra', birthDate: '1960-01-01' }); // homonyme, autre date
    expect((await pending()).json().data).toHaveLength(1);
  });

  it('un enfant ajouté par son papa et déjà suivi au cabinet est aussi détecté', async () => {
    const child = (await ctx.app.inject({ method: 'POST', url: '/api/v1/patients', headers: as(secretary), payload: { firstName: 'Adam', lastName: 'Amrani', birthDate: '2019-09-02', phone: '+212600000888' } })).json().id;
    const papa = await registerPatient(ctx.app);
    await ctx.app.inject({ method: 'POST', url: '/api/v1/me/family', headers: as(papa), payload: { firstName: 'Adam', lastName: 'Amrani', birthDate: '2019-09-02', relationship: 'child' } });
    const list = (await pending()).json().data;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ target: { id: child }, sourceHasAccount: false });
  });
});

describe('validation par le secrétariat : fusion complète', () => {
  it('le patient retrouve tout son historique, sans doublon, et sa session se met à jour', async () => {
    const historical = await historicalRecord();
    const patient = await registerPatient(ctx.app, { ...IDENTITY, email: 'fatima@cura.test' });
    // Réservation faite dans l'app AVANT la validation.
    const [slot] = await seedSlots(ctx.c.pool, doctorId, tomorrowAt10(), 1);
    await ctx.app.inject({ method: 'POST', url: '/api/v1/appointments', headers: as(patient), payload: { slotId: slot, appointmentTypeId: typeId, idempotencyKey: randomUUID() } });
    const own = `/api/v1/patients/${patient.user.patientId}`;
    await ctx.app.inject({ method: 'PUT', url: `${own}/medical-profile`, headers: as(patient), payload: { bloodType: 'A-' } });
    await ctx.app.inject({ method: 'POST', url: `${own}/health/entries`, headers: as(patient), payload: { kind: 'allergy', label: 'Arachides' } });
    await ctx.app.inject({ method: 'PUT', url: `${own}/health/lifestyle`, headers: as(patient), payload: { tobacco: 'current', activity: 'weekly_1_2' } });
    await ctx.app.inject({ method: 'POST', url: `${own}/health/measurements`, headers: as(patient), payload: { measuredOn: '2024-05-01', weightKg: 64 } });
    const uploaded = await ctx.app.inject({
      method: 'POST',
      url: `${own}/documents?category=lab_result&title=Bilan&fileName=bilan.pdf`,
      headers: { ...as(patient), 'content-type': 'application/pdf' },
      payload: Buffer.from('%PDF-1.7 %%EOF'),
    });
    expect(uploaded.statusCode).toBe(201);

    const requestId = (await pending()).json().data[0].id;
    const res = await approve(requestId);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ patient: { id: historical, email: 'fatima@cura.test', nationalId: 'BK123456' }, movedAppointments: 1 });

    // L'ancien jeton désigne l'ancien dossier : il est refusé, le refresh donne un jeton à jour.
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/patients/me', headers: as(patient) })).json().code).toBe('SESSION_REVOKED');
    const refresh = await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/refresh', headers: as(patient) });
    expect(refresh.statusCode).toBe(200);
    expect(refresh.json().user.patientId).toBe(historical);
    const session: Session = { user: refresh.json().user, csrf: refresh.json().csrfToken, cookies: { ...patient.cookies, ...cookiesOf(refresh) } };

    const past = (await ctx.app.inject({ method: 'GET', url: '/api/v1/appointments/me?scope=past', headers: as(session) })).json().data;
    const upcoming = (await ctx.app.inject({ method: 'GET', url: '/api/v1/appointments/me', headers: as(session) })).json().data;
    expect(past).toHaveLength(1);
    expect(upcoming).toHaveLength(1);

    const profile = (await ctx.app.inject({ method: 'GET', url: `/api/v1/patients/${historical}/medical-profile`, headers: as(session) })).json();
    expect(profile).toMatchObject({ bloodType: 'O+' }); // historique prioritaire
    // Profil santé : rien n'est perdu ; habitudes du dossier historique prioritaires, complétées par l'app.
    const health = (await ctx.app.inject({ method: 'GET', url: `/api/v1/patients/${historical}/health`, headers: as(session) })).json();
    expect(health.entries.map((e: { label: string }) => e.label).sort()).toEqual(['Arachides', 'Pénicilline']);
    expect(health.lifestyle).toMatchObject({ tobacco: 'never', activity: 'weekly_1_2', alcohol: null });
    expect(health.measurements).toMatchObject([{ measuredOn: '2024-05-01', weightKg: 64 }]);
    // Documents : rattachés au dossier conservé, fichier toujours lisible.
    const docs = (await ctx.app.inject({ method: 'GET', url: `/api/v1/patients/${historical}/documents`, headers: as(session) })).json().data;
    expect(docs).toMatchObject([{ id: uploaded.json().id, title: 'Bilan', patientId: historical }]);
    const file = await ctx.app.inject({ method: 'GET', url: `/api/v1/patients/${historical}/documents/${docs[0].id}/file`, headers: as(session) });
    expect(file.body).toBe('%PDF-1.7 %%EOF');

    const archived = await ctx.c.pool.query(`SELECT deleted_at, merged_into FROM patients WHERE id = $1`, [patient.user.patientId]);
    expect(archived.rows[0].merged_into).toBe(historical);
    expect(archived.rows[0].deleted_at).not.toBeNull();
    expect((await pending()).json().data).toEqual([]);
  });

  it('une demande ne se traite qu’une fois ; refusée puis validée → 409', async () => {
    await historicalRecord();
    await registerPatient(ctx.app, { ...IDENTITY });
    const id = (await pending()).json().data[0].id;
    expect((await approve(id)).statusCode).toBe(200);
    expect((await approve(id)).json().code).toBe('ALREADY_DECIDED');

    await historicalRecord('CD654321'); // second dossier, même identité (doublon historique)
    await registerPatient(ctx.app, { ...IDENTITY });
    const second = (await pending()).json().data[0].id;
    expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/patient-link-requests/${second}/reject`, headers: as(secretary) })).statusCode).toBe(204);
    expect((await approve(second)).statusCode).toBe(409);
  });

  it('RDV en conflit entre les deux dossiers → 409 explicite et RIEN n’est modifié', async () => {
    const historical = await historicalRecord();
    const patient = await registerPatient(ctx.app, { ...IDENTITY });
    const [slotA] = await seedSlots(ctx.c.pool, doctorId, tomorrowAt10(), 1);
    const otherDoctor = await seedDoctor(ctx.c.pool);
    const [slotB] = await seedSlots(ctx.c.pool, otherDoctor, tomorrowAt10(), 1);
    await ctx.c.services.booking.book({ patientId: historical, slotId: slotA!, appointmentTypeId: typeId, idempotencyKey: randomUUID(), source: 'desk' });
    await ctx.c.services.booking.book({ patientId: patient.user.patientId!, slotId: slotB!, appointmentTypeId: typeId, idempotencyKey: randomUUID(), source: 'desk' });

    const res = await approve((await pending()).json().data[0].id);
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('MERGE_CONFLICT');
    expect(res.json().message).toContain('Annulez le rendez-vous en double');
    // Atomicité : le dossier de l'app est intact, la demande toujours en attente.
    const source = await ctx.c.pool.query(`SELECT deleted_at FROM patients WHERE id = $1`, [patient.user.patientId]);
    expect(source.rows[0].deleted_at).toBeNull();
    expect((await pending()).json().data).toHaveLength(1);
  });

  it('demande manuelle du secrétariat ; dossier cible déjà doté d’un compte → 409 ; mêmes dossiers → 422', async () => {
    const historical = await historicalRecord();
    const patient = await registerPatient(ctx.app, { firstName: 'Fati', lastName: 'Zahra', birthDate: IDENTITY.birthDate }); // non détecté (prénom différent)
    expect((await pending()).json().data).toHaveLength(0);
    const create = (source: string, target: string) =>
      ctx.app.inject({ method: 'POST', url: `/api/v1/patients/${source}/link-requests`, headers: as(secretary), payload: { targetPatientId: target } });

    expect((await create(patient.user.patientId!, historical)).statusCode).toBe(201);
    expect((await create(patient.user.patientId!, historical)).json().code).toBe('ALREADY_REQUESTED');
    expect((await create(historical, patient.user.patientId!)).json().code).toBe('TARGET_HAS_ACCOUNT');
    expect((await create(historical, historical)).json().code).toBe('SAME_PATIENT');
  });

  it('RBAC : un patient ne voit ni ne valide les rapprochements', async () => {
    await historicalRecord();
    const patient = await registerPatient(ctx.app, { ...IDENTITY });
    const id = (await pending()).json().data[0].id;
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/patient-link-requests', headers: as(patient) })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/patient-link-requests/${id}/approve`, headers: as(patient) })).statusCode).toBe(403);
  });
});

describe('historique des visites d’un patient (cabinet)', () => {
  it('le médecin voit toutes les visites passées du patient, paginées', async () => {
    const historical = await historicalRecord();
    const { rows } = await ctx.c.pool.query(`SELECT id FROM doctors LIMIT 1`);
    const doctor = await staffSession(ctx, 'doctor', rows[0].id);
    const res = await ctx.app.inject({ method: 'GET', url: `/api/v1/patients/${historical}/appointments?limit=10`, headers: as(doctor) });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.map((a: { status: string }) => a.status)).toEqual(['completed']);
    expect(res.json().page).toMatchObject({ hasMore: false, limit: 10 });
    expect((await ctx.app.inject({ method: 'GET', url: `/api/v1/patients/${randomUUID()}/appointments`, headers: as(doctor) })).statusCode).toBe(404);
    const patient = await registerPatient(ctx.app);
    expect((await ctx.app.inject({ method: 'GET', url: `/api/v1/patients/${historical}/appointments`, headers: as(patient) })).statusCode).toBe(403);
  });
});

it('garde-fou : le mot de passe de test reste valide (sanity)', () => {
  expect(PASSWORD.length).toBeGreaterThanOrEqual(12);
  expect(COOKIE.access).toBe('cura_at');
});
