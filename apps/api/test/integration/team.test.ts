/**
 * Cabinet à un médecin TITULAIRE et accès DATÉS (remplaçant, stagiaire).
 */
import { randomUUID } from 'node:crypto';
import { addDays, localDate } from '@cura/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Clock } from '../../src/common/clock';
import { as, createTestContext, login, PASSWORD, resetState, seedAppointmentType, seedPatients, seedSlots, type Session, staffSession, type TestContext } from './helpers';

const TZ = 'Africa/Casablanca';
/** Horloge fixée (un matin) : les règles « le jour même » ne dépendent pas de l'heure du test. */
const NOW = new Date('2030-06-20T08:00:00Z');
const clock: Clock = { now: () => NOW };
let ctx: TestContext;
let admin: Session;
let titular: Session;
let titularDoctorId: string;
let today: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { clock });
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  admin = await staffSession(ctx, 'admin');
  // Le premier médecin du cabinet devient le titulaire.
  const doctor = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/doctors',
    headers: as(admin),
    payload: { firstName: 'Karim', lastName: 'Benali', specialty: 'Médecine générale', registrationNumber: 'TIT-001', timezone: TZ },
  });
  expect(doctor.json().isTitular).toBe(true);
  titularDoctorId = doctor.json().id;
  titular = await staffSession(ctx, 'doctor', titularDoctorId);
  today = localDate(NOW, TZ);
});

const post = (url: string, s: Session, payload?: object) => ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: as(s), payload });
const get = (url: string, s: Session) => ctx.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: as(s) });

const replacement = (over: Record<string, unknown> = {}) => ({
  firstName: 'Salma',
  lastName: 'Bennani',
  specialty: 'Médecine générale',
  registrationNumber: `REP-${randomUUID().slice(0, 6)}`,
  email: `remplacant-${randomUUID().slice(0, 6)}@cabinet.ma`,
  password: PASSWORD,
  startsOn: today,
  endsOn: addDays(today, 14),
  ...over,
});
const intern = (over: Record<string, unknown> = {}) => ({
  firstName: 'Yassine',
  lastName: 'Idrissi',
  email: `stagiaire-${randomUUID().slice(0, 6)}@cabinet.ma`,
  password: PASSWORD,
  startsOn: today,
  endsOn: addDays(today, 30),
  ...over,
});
const tryLogin = (email: string) => ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password: PASSWORD } });

describe('un seul médecin titulaire', () => {
  it('un second médecin créé n’est pas titulaire ; les patients ne voient que le titulaire', async () => {
    const second = await post('/doctors', admin, { firstName: 'Omar', lastName: 'Tazi', specialty: 'Pédiatrie', registrationNumber: 'MED-777', timezone: TZ });
    expect(second.json().isTitular).toBe(false);
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/public/doctors' });
    expect(res.json().data.map((d: { id: string }) => d.id)).toEqual([titularDoctorId]);
  });

  it('un médecin non titulaire sans accès en cours ne peut pas se connecter', async () => {
    const other = (await post('/doctors', admin, { firstName: 'Omar', lastName: 'Tazi', specialty: 'Pédiatrie', registrationNumber: 'MED-778', timezone: TZ })).json().id;
    const res = await post('/users', admin, { email: 'omar@cabinet.ma', password: PASSWORD, role: 'doctor', doctorId: other });
    expect(res.statusCode).toBe(201);
    const denied = await tryLogin('omar@cabinet.ma');
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toMatchObject({ code: 'ACCESS_NOT_ACTIVE', message: 'Aucun accès au cabinet n’est ouvert pour ce compte.' });
  });
});

describe('remplaçant', () => {
  it('pendant sa période : agit sur l’agenda du titulaire (file, arrivées, consultation) ; voit la date de fin', async () => {
    const added = await post('/team/replacements', titular, replacement({ email: 'salma@cabinet.ma' }));
    expect(added.statusCode).toBe(201);
    expect(added.json()).toMatchObject({ kind: 'replacement', status: 'active', firstName: 'Salma' });

    const rep = await login(ctx.app, 'salma@cabinet.ma');
    expect(rep.user.access).toEqual({ kind: 'replacement', endsOn: addDays(today, 14) });
    expect((await get(`/queue?doctorId=${titularDoctorId}`, rep)).statusCode).toBe(200);

    // Un patient sans rendez-vous chez le titulaire : le remplaçant l'appelle en consultation.
    const [patientId] = await seedPatients(ctx.c.pool, 1);
    const typeId = await seedAppointmentType(ctx.c.pool);
    const walkIn = await post('/walk-ins', rep, { patientId, doctorId: titularDoctorId, appointmentTypeId: typeId });
    expect(walkIn.statusCode).toBe(201);
    const started = await post(`/appointments/${walkIn.json().id}/start`, rep, {});
    expect(started.statusCode).toBe(200);
    // Traçabilité : le compte du remplaçant est celui qui a démarré la consultation.
    const { rows } = await ctx.c.pool.query(
      `SELECT u.email FROM appointment_status_changes c JOIN users u ON u.id = c.actor_user_id WHERE c.appointment_id = $1 AND c.to_status = 'in_consultation'`,
      [walkIn.json().id],
    );
    expect(rows[0].email).toBe('salma@cabinet.ma');
  });

  it('ne gère ni les tarifs ni l’équipe (réservés au titulaire)', async () => {
    await post('/team/replacements', titular, replacement({ email: 'salma@cabinet.ma' }));
    const rep = await login(ctx.app, 'salma@cabinet.ma');
    const service = await post('/appointment-types', rep, { code: 'X1', label: 'Nouveau soin', durationMinutes: 20, colorHex: '#2563EB' });
    expect(service.statusCode).toBe(403);
    expect(service.json().message).toContain('médecin titulaire');
    expect((await get('/team', rep)).statusCode).toBe(403);
    expect((await post('/team/interns', rep, intern())).statusCode).toBe(403);
  });

  it('avant sa période : connexion refusée avec la date de début', async () => {
    await post('/team/replacements', titular, replacement({ email: 'futur@cabinet.ma', startsOn: addDays(today, 10), endsOn: addDays(today, 20) }));
    const res = await tryLogin('futur@cabinet.ma');
    expect(res.statusCode).toBe(403);
    const [y, m, d] = addDays(today, 10).split('-');
    expect(res.json()).toMatchObject({ code: 'ACCESS_NOT_ACTIVE', message: `Votre accès au cabinet commence le ${d}/${m}/${y}.` });
  });

  it('période terminée : connexion refusée avec la date de fin', async () => {
    const access = (await post('/team/replacements', titular, replacement({ email: 'passe@cabinet.ma' }))).json();
    const patched = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/team/${access.id}`,
      headers: as(titular),
      payload: { startsOn: addDays(today, -20), endsOn: addDays(today, -1) },
    });
    expect(patched.json().status).toBe('ended');
    const res = await tryLogin('passe@cabinet.ma');
    expect(res.statusCode).toBe(403);
    expect(res.json().message).toContain('a pris fin');
  });

  it('fin anticipée : la session ouverte est coupée aussitôt (jeton et renouvellement)', async () => {
    const access = (await post('/team/replacements', titular, replacement({ email: 'salma@cabinet.ma' }))).json();
    const rep = await login(ctx.app, 'salma@cabinet.ma');
    expect((await get('/auth/me', rep)).statusCode).toBe(200);

    const ended = await post(`/team/${access.id}/end`, titular);
    expect(ended.json().status).toBe('ended');
    expect((await get('/auth/me', rep)).statusCode).toBe(401);
    const refresh = await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/refresh', headers: as(rep) });
    expect([401, 403]).toContain(refresh.statusCode);
    expect((await tryLogin('salma@cabinet.ma')).statusCode).toBe(403);
  });
});

describe('stagiaire', () => {
  async function internSession() {
    await post('/team/interns', admin, intern({ email: 'yassine@cabinet.ma' }));
    return login(ctx.app, 'yassine@cabinet.ma');
  }

  it('consulte l’agenda, la file, les dossiers et le profil médical ; enregistre les arrivées', async () => {
    const stagiaire = await internSession();
    expect(stagiaire.user).toMatchObject({ role: 'intern', access: { kind: 'intern' } });
    const [patientId] = await seedPatients(ctx.c.pool, 1);
    const typeId = await seedAppointmentType(ctx.c.pool);

    expect((await get(`/queue?doctorId=${titularDoctorId}`, stagiaire)).statusCode).toBe(200);
    expect((await get('/patients', stagiaire)).statusCode).toBe(200);
    expect((await get(`/patients/${patientId}`, stagiaire)).statusCode).toBe(200);
    expect((await get(`/patients/${patientId}/medical-profile`, stagiaire)).statusCode).toBe(200);
    expect((await get(`/patients/${patientId}/family`, stagiaire)).statusCode).toBe(200);
    const from = new Date().toISOString();
    const to = new Date(Date.now() + 86_400_000).toISOString();
    expect((await get(`/appointments?doctorId=${titularDoctorId}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, stagiaire)).statusCode).toBe(200);

    // Arrivée : le secrétariat crée la visite, le stagiaire l'enregistre.
    const secretary = await staffSession(ctx, 'secretary');
    const booked = await post('/walk-ins', secretary, { patientId, doctorId: titularDoctorId, appointmentTypeId: typeId });
    expect(booked.statusCode).toBe(201);
  });

  it('ne modifie rien : profil médical, dossiers, réservations, consultations, équipe → 403', async () => {
    const stagiaire = await internSession();
    const [patientId] = await seedPatients(ctx.c.pool, 1);
    const typeId = await seedAppointmentType(ctx.c.pool);
    const medical = await ctx.app.inject({ method: 'PUT', url: `/api/v1/patients/${patientId}/medical-profile`, headers: as(stagiaire), payload: {} });
    expect(medical.statusCode).toBe(403);
    expect(medical.json().message).toContain('lecture seule');
    expect((await post('/patients', stagiaire, { firstName: 'A', lastName: 'B', birthDate: '1990-01-01', phone: '+212600000099' })).statusCode).toBe(403);
    expect((await post('/walk-ins', stagiaire, { patientId, doctorId: titularDoctorId, appointmentTypeId: typeId })).statusCode).toBe(403);
    expect((await get('/team', stagiaire)).statusCode).toBe(403);
  });

  it('peut enregistrer une arrivée', async () => {
    const stagiaire = await internSession();
    const secretary = await staffSession(ctx, 'secretary');
    const [patientId] = await seedPatients(ctx.c.pool, 1);
    const typeId = await seedAppointmentType(ctx.c.pool);
    // Créneau à la minute près (comme ceux générés par le cabinet), le jour même, dans 3 heures.
    const start = new Date('2030-06-20T11:00:00Z');
    const [slotId] = await seedSlots(ctx.c.pool, titularDoctorId, start, 1);
    const appt = await post('/appointments', secretary, { slotId, appointmentTypeId: typeId, idempotencyKey: randomUUID(), patientId });
    expect(appt.statusCode).toBe(201);
    const checkIn = await post(`/appointments/${appt.json().id}/check-in`, stagiaire, {});
    expect(checkIn.statusCode).toBe(200);
    expect(checkIn.json().status).toBe('checked_in');
  });
});

describe('gestion de l’équipe', () => {
  it('titulaire et admin gèrent ; le secrétariat non', async () => {
    const secretary = await staffSession(ctx, 'secretary');
    expect((await get('/team', secretary)).statusCode).toBe(403);
    expect((await post('/team/interns', secretary, intern())).statusCode).toBe(403);
    expect((await post('/team/interns', admin, intern())).statusCode).toBe(201);
    const team = (await get('/team', titular)).json();
    expect(team.titular).toMatchObject({ id: titularDoctorId, lastName: 'Benali' });
    expect(team.accesses).toHaveLength(1);
  });

  it('règles : fin avant début, plus d’un an, email déjà pris', async () => {
    const before = await post('/team/interns', titular, intern({ startsOn: addDays(today, 5), endsOn: today }));
    expect(before.statusCode).toBe(400);
    expect((await post('/team/interns', titular, intern({ endsOn: addDays(today, 400) }))).statusCode).toBe(400);
    await post('/team/interns', titular, intern({ email: 'pris@cabinet.ma' }));
    const dup = await post('/team/replacements', titular, replacement({ email: 'pris@cabinet.ma' }));
    expect(dup.statusCode).toBe(409);
    expect(dup.json().code).toBe('EMAIL_TAKEN');
  });
});
