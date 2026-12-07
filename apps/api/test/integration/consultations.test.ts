/**
 * Suivi des consultations : compte rendu rattaché à la visite (ou libre), étapes datées, partie
 * médicale réservée au cabinet, résumé visible du patient, correction par l'auteur seulement
 * (tracée), documents rattachés, fusion de dossiers, accès (jamais le secrétariat).
 */
import { randomUUID } from 'node:crypto';
import { addDays, localDate } from '@cura/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  as,
  createTestContext,
  login,
  PASSWORD,
  registerPatient,
  resetState,
  seedAppointmentType,
  type Session,
  staffSession,
  type TestContext,
  titularSession,
} from './helpers';

let ctx: TestContext;
let titular: Session;
let doctorId: string;
let secretary: Session;
let patient: Session;
let pid: string;
let typeId: string;

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  ({ session: titular, doctorId } = await titularSession(ctx));
  secretary = await staffSession(ctx, 'secretary');
  patient = await registerPatient(ctx.app, { firstName: 'Amina' });
  pid = patient.user.patientId!;
  typeId = await seedAppointmentType(ctx.c.pool);
});

const req = (s: Session | null, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: s ? as(s) : {}, ...(payload ? { payload } : {}) });

/** Patient arrivé sans rendez-vous (secrétariat), puis appelé par le médecin si demandé. */
async function visit(patientId = pid, opts: { start?: boolean; complete?: boolean } = { start: true }): Promise<string> {
  const walkIn = await req(secretary, 'POST', '/walk-ins', { patientId, doctorId, appointmentTypeId: typeId });
  expect(walkIn.statusCode).toBe(201);
  const id: string = walkIn.json().id;
  if (opts.start || opts.complete) expect((await req(titular, 'POST', `/appointments/${id}/start`)).statusCode).toBe(200);
  if (opts.complete) expect((await req(titular, 'POST', `/appointments/${id}/complete`)).statusCode).toBe(200);
  return id;
}

const REPORT = {
  reason: 'Toux depuis 5 jours',
  examination: 'Auscultation : sibilants bilatéraux. T° 38,2.',
  diagnosis: 'Bronchite aiguë',
  plan: 'Repos 3 jours, contrôle si fièvre persistante.',
  patientSummary: 'Bronchite. Reposez-vous 3 jours et buvez beaucoup.',
};

/** Remplaçant en cours de période, sur l'agenda du titulaire. */
async function replacementSession(): Promise<Session> {
  const today = localDate(new Date(), 'Africa/Casablanca');
  const email = `remplacant-${randomUUID().slice(0, 6)}@cabinet.ma`;
  const added = await req(titular, 'POST', '/team/replacements', {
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
  return login(ctx.app, email);
}

const timeline = async (s: Session, patientId = pid, query = '') => req(s, 'GET', `/patients/${patientId}/consultations${query}`);

describe('compte rendu d’une visite', () => {
  it('le médecin l’écrit pendant la consultation : étapes datées, partie médicale, auteur ; 201', async () => {
    const appointmentId = await visit();
    const res = await req(titular, 'POST', `/patients/${pid}/consultations`, { appointmentId, ...REPORT });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      reason: REPORT.reason,
      patientSummary: REPORT.patientSummary,
      clinical: { examination: REPORT.examination, diagnosis: REPORT.diagnosis, plan: REPORT.plan },
      author: { name: 'Karim Benali', asReplacement: false },
      canEdit: true,
    });

    const items = (await timeline(titular)).json().data;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      key: res.json().id,
      doctor: { id: doctorId, name: 'Karim Benali' },
      appointment: { id: appointmentId, appointmentTypeId: typeId, typeLabel: 'Consultation', isWalkIn: true, completedAt: null },
      consultation: { id: res.json().id },
      documents: [],
    });
    expect(items[0].appointment.checkedInAt).not.toBeNull();
    expect(items[0].appointment.startedAt).not.toBeNull();
  });

  it('visite terminée sans compte rendu : présente dans le suivi, à compléter ensuite', async () => {
    const appointmentId = await visit(pid, { complete: true });
    const [item] = (await timeline(titular)).json().data;
    expect(item).toMatchObject({ key: appointmentId, consultation: null, appointment: { id: appointmentId } });
    expect(item.appointment.completedAt).not.toBeNull();

    expect((await req(titular, 'POST', `/patients/${pid}/consultations`, { appointmentId, diagnosis: 'Angine' })).statusCode).toBe(201);
    expect((await timeline(titular)).json().data[0].consultation.clinical.diagnosis).toBe('Angine');
  });

  it('pas avant l’appel du patient (422), un seul par rendez-vous (409), rendez-vous d’un autre dossier (404)', async () => {
    const waiting = await visit(pid, {});
    const early = await req(titular, 'POST', `/patients/${pid}/consultations`, { appointmentId: waiting, ...REPORT });
    expect(early.statusCode).toBe(422);
    expect(early.json().code).toBe('CONSULTATION_NOT_STARTED');

    await req(titular, 'POST', `/appointments/${waiting}/start`);
    expect((await req(titular, 'POST', `/patients/${pid}/consultations`, { appointmentId: waiting, ...REPORT })).statusCode).toBe(201);
    const twice = await req(titular, 'POST', `/patients/${pid}/consultations`, { appointmentId: waiting, reason: 'Encore' });
    expect(twice.statusCode).toBe(409);
    expect(twice.json().code).toBe('CONSULTATION_EXISTS');

    const other = await registerPatient(ctx.app, { firstName: 'Yasmine', phone: '+212600000002' });
    const res = await req(titular, 'POST', `/patients/${other.user.patientId}/consultations`, { appointmentId: waiting, reason: 'X' });
    expect(res.statusCode).toBe(404);
  });

  it('compte rendu vide (400), balise HTML (400)', async () => {
    const appointmentId = await visit();
    const empty = await req(titular, 'POST', `/patients/${pid}/consultations`, { appointmentId, reason: '   ', plan: null });
    expect(empty.statusCode).toBe(400);
    expect((await req(titular, 'POST', `/patients/${pid}/consultations`, { appointmentId, reason: '<script>x</script>' })).statusCode).toBe(400);
  });
});

describe('consultation sans rendez-vous', () => {
  it('datée maintenant par défaut, ou à une date passée ; jamais dans le futur (422)', async () => {
    const now = await req(titular, 'POST', `/patients/${pid}/consultations`, { reason: 'Avis sur bilan' });
    expect(now.statusCode).toBe(201);
    const past = await req(titular, 'POST', `/patients/${pid}/consultations`, { reason: 'Ancien', occurredAt: '2024-05-02T10:00:00.000Z' });
    expect(past.statusCode).toBe(201);
    const future = await req(titular, 'POST', `/patients/${pid}/consultations`, { reason: 'Demain', occurredAt: '2099-01-01T10:00:00.000Z' });
    expect(future.statusCode).toBe(422);
    expect(future.json().code).toBe('CONSULTATION_IN_FUTURE');

    const items = (await timeline(titular)).json().data;
    expect(items.map((i: { consultation: { reason: string } }) => i.consultation.reason)).toEqual(['Avis sur bilan', 'Ancien']);
    expect(items[1]).toMatchObject({ at: '2024-05-02T10:00:00.000Z', appointment: null, doctor: { id: doctorId } });
  });

  it('pagination par curseur, plus récentes d’abord, visites et comptes rendus mêlés', async () => {
    await req(titular, 'POST', `/patients/${pid}/consultations`, { reason: 'Un', occurredAt: '2024-01-01T10:00:00.000Z' });
    await req(titular, 'POST', `/patients/${pid}/consultations`, { reason: 'Deux', occurredAt: '2024-02-01T10:00:00.000Z' });
    const appointmentId = await visit(pid, { complete: true });

    const first = (await timeline(titular, pid, '?limit=2')).json();
    expect(first.page.hasMore).toBe(true);
    expect(first.data.map((i: { key: string }) => i.key)[0]).toBe(appointmentId);
    expect(first.data[1].consultation.reason).toBe('Deux');
    const second = (await timeline(titular, pid, `?limit=2&cursor=${first.page.nextCursor}`)).json();
    expect(second.page.hasMore).toBe(false);
    expect(second.data.map((i: { consultation: { reason: string } }) => i.consultation.reason)).toEqual(['Un']);
  });
});

describe('remplaçant', () => {
  it('écrit sur l’agenda du titulaire ; « remplaçant » est indiqué ; lui seul corrige son compte rendu', async () => {
    const rep = await replacementSession();
    const res = await req(rep, 'POST', `/patients/${pid}/consultations`, { appointmentId: await visit(), ...REPORT });
    expect(res.statusCode).toBe(201);
    expect(res.json().author).toEqual({ name: 'Salma Bennani', asReplacement: true });
    const [item] = (await timeline(titular)).json().data;
    expect(item.doctor.id).toBe(doctorId);
    expect(item.consultation.canEdit).toBe(false);
    expect((await req(titular, 'PUT', `/patients/${pid}/consultations/${res.json().id}`, REPORT)).statusCode).toBe(403);
    expect((await req(rep, 'PUT', `/patients/${pid}/consultations/${res.json().id}`, { ...REPORT, plan: 'Contrôle J7' })).statusCode).toBe(200);
  });
});

describe('qui voit quoi', () => {
  it('patient : motif et résumé seulement, pas la partie médicale ; ne corrige rien', async () => {
    await req(titular, 'POST', `/patients/${pid}/consultations`, { appointmentId: await visit(), ...REPORT });
    const res = await timeline(patient);
    expect(res.statusCode).toBe(200);
    const [item] = res.json().data;
    expect(item.consultation).toMatchObject({ reason: REPORT.reason, patientSummary: REPORT.patientSummary, clinical: null, canEdit: false });
    expect(JSON.stringify(res.json())).not.toContain('sibilants');
    expect((await req(patient, 'POST', `/patients/${pid}/consultations`, { reason: 'Moi' })).statusCode).toBe(403);
  });

  it('secrétariat : 403 ; autre patient : 404 ; sans session : 401', async () => {
    expect((await timeline(secretary)).statusCode).toBe(403);
    expect((await req(secretary, 'POST', `/patients/${pid}/consultations`, { reason: 'X' })).statusCode).toBe(403);
    const stranger = await registerPatient(ctx.app, { firstName: 'Omar', phone: '+212600000003' });
    expect((await timeline(stranger)).statusCode).toBe(404);
    expect((await req(null, 'GET', `/patients/${pid}/consultations`)).statusCode).toBe(401);
  });

  it('stagiaire : lit tout (partie médicale comprise), n’écrit rien', async () => {
    await req(titular, 'POST', `/patients/${pid}/consultations`, { appointmentId: await visit(), ...REPORT });
    const today = localDate(new Date(), 'Africa/Casablanca');
    const email = `stagiaire-${randomUUID().slice(0, 6)}@cabinet.ma`;
    const added = await req(titular, 'POST', '/team/interns', {
      firstName: 'Yassine',
      lastName: 'Idrissi',
      email,
      password: PASSWORD,
      startsOn: today,
      endsOn: addDays(today, 30),
    });
    expect(added.statusCode).toBe(201);
    const intern = await login(ctx.app, email);
    const [item] = (await timeline(intern)).json().data;
    expect(item.consultation.clinical.diagnosis).toBe(REPORT.diagnosis);
    expect(item.consultation.canEdit).toBe(false);
    expect((await req(intern, 'POST', `/patients/${pid}/consultations`, { reason: 'X' })).statusCode).toBe(403);
  });
});

describe('correction', () => {
  it('par son auteur : rubriques modifiées tracées (sans les valeurs), journal d’activité', async () => {
    const created = (await req(titular, 'POST', `/patients/${pid}/consultations`, { appointmentId: await visit(), ...REPORT })).json();
    const res = await req(titular, 'PUT', `/patients/${pid}/consultations/${created.id}`, { ...REPORT, diagnosis: 'Bronchite asthmatiforme' });
    expect(res.statusCode).toBe(200);
    expect(res.json().clinical.diagnosis).toBe('Bronchite asthmatiforme');

    const { rows: changes } = await ctx.c.pool.query(
      `SELECT fields FROM patient_medical_profile_changes WHERE patient_id = $1 ORDER BY id`,
      [pid],
    );
    expect(changes.map((c) => c.fields)).toEqual([['consultation'], ['consultation.diagnosis']]);
    expect(JSON.stringify(changes)).not.toContain('Bronchite');
    const { rows: activity } = await ctx.c.pool.query(`SELECT action FROM activity_log WHERE subject_id = $1 ORDER BY at`, [created.id]);
    expect(activity.map((a) => a.action)).toEqual(['consultation.created', 'consultation.updated']);

    // Rien de changé : rien de tracé.
    await req(titular, 'PUT', `/patients/${pid}/consultations/${created.id}`, { ...REPORT, diagnosis: 'Bronchite asthmatiforme' });
    const { rowCount } = await ctx.c.pool.query(`SELECT 1 FROM patient_medical_profile_changes WHERE patient_id = $1`, [pid]);
    expect(rowCount).toBe(2);
  });

  it('par un autre médecin (le remplaçant) : 403 ; compte rendu inconnu : 404', async () => {
    const created = (await req(titular, 'POST', `/patients/${pid}/consultations`, { reason: 'Avis' })).json();
    const other = await replacementSession();
    const res = await req(other, 'PUT', `/patients/${pid}/consultations/${created.id}`, { reason: 'Autre avis' });
    expect(res.statusCode).toBe(403);
    expect(res.json().message).toContain('Seul le médecin qui a écrit ce compte rendu');
    expect((await req(titular, 'PUT', `/patients/${pid}/consultations/${randomUUID()}`, { reason: 'X' })).statusCode).toBe(404);
  });
});

describe('documents rattachés', () => {
  const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(512, 0x41), Buffer.from('\n%%EOF\n')]);
  const upload = (s: Session, patientId: string, meta: Record<string, string>) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/documents?${new URLSearchParams({ category: 'prescription', title: 'Ordonnance', fileName: 'ordonnance.pdf', ...meta })}`,
      headers: { ...as(s), 'content-type': 'application/pdf' },
      payload: PDF,
    });

  it('le médecin joint une ordonnance au compte rendu : elle apparaît dans le suivi et dans les documents', async () => {
    const created = (await req(titular, 'POST', `/patients/${pid}/consultations`, { appointmentId: await visit(), ...REPORT })).json();
    const res = await upload(titular, pid, { consultationId: created.id });
    expect(res.statusCode).toBe(201);
    expect(res.json().consultationId).toBe(created.id);

    const [item] = (await timeline(patient)).json().data;
    expect(item.documents.map((d: { id: string }) => d.id)).toEqual([res.json().id]);
    expect((await req(patient, 'GET', `/patients/${pid}/documents`)).json().data[0].consultationId).toBe(created.id);
  });

  it('le patient ne rattache rien (403) ; compte rendu d’un autre dossier (404)', async () => {
    const created = (await req(titular, 'POST', `/patients/${pid}/consultations`, { reason: 'Avis' })).json();
    expect((await upload(patient, pid, { consultationId: created.id })).statusCode).toBe(403);
    const other = await registerPatient(ctx.app, { firstName: 'Yasmine', phone: '+212600000002' });
    expect((await upload(titular, other.user.patientId!, { consultationId: created.id })).statusCode).toBe(404);
  });
});

describe('fusion de dossiers', () => {
  it('les comptes rendus suivent le dossier conservé', async () => {
    const created = (await req(titular, 'POST', `/patients/${pid}/consultations`, { reason: 'Avis' })).json();
    const { rows } = await ctx.c.pool.query<{ id: string }>(
      `INSERT INTO patients (first_name, last_name, birth_date, phone) VALUES ('Amina', 'Benali', '1992-03-14', '+212600000001') RETURNING id`,
    );
    const moved = await ctx.c.repositories.consultations.mergeInto(pid, rows[0]!.id, ctx.c.pool);
    expect(moved).toBe(1);
    const [item] = (await timeline(titular, rows[0]!.id)).json().data;
    expect(item.consultation.id).toBe(created.id);
  });
});
