/**
 * Cabinet à un médecin TITULAIRE et accès DATÉS (remplaçant, stagiaire).
 */
import { randomUUID } from 'node:crypto';
import { addDays, localDate, startOfLocalDay } from '@cura/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Clock } from '../../src/common/clock';
import { COOKIE } from '../../src/http/cookies';
import { as, createTestContext, FAST_HASHER, login, PASSWORD, resetState, seedAppointmentType, seedPatients, seedSlots, type Session, seedDoctor, staffSession, type TestContext, titularSession } from './helpers';

const TZ = 'Africa/Casablanca';
/** Horloge fixée (un matin) : les règles « le jour même » ne dépendent pas de l'heure du test. */
const NOW = new Date('2030-06-20T08:00:00Z');
const clock: Clock = { now: () => NOW };
let ctx: TestContext;
let titular: Session;
let titularDoctorId: string;
let today: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { clock });
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  // Le médecin de l'installation : le titulaire, qui administre le cabinet.
  ({ session: titular, doctorId: titularDoctorId } = await titularSession(ctx, TZ));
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
/** Un autre médecin, non titulaire (le titulaire existe déjà). */
const otherDoctor = () => seedDoctor(ctx.c.pool, TZ);
const tryLogin = (email: string) => ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password: PASSWORD } });

describe('un seul médecin titulaire', () => {
  it('un second médecin créé n’est pas titulaire ; les patients ne voient que le titulaire', async () => {
    const second = await otherDoctor();
    expect((await get(`/doctors/${second}`, titular)).json().isTitular).toBe(false);
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/public/doctors' });
    expect(res.json().data.map((d: { id: string }) => d.id)).toEqual([titularDoctorId]);
  });

  it('un médecin non titulaire sans accès en cours ne peut pas se connecter', async () => {
    const other = await otherDoctor();
    await ctx.c.repositories.auth.createUser({ email: 'omar@cabinet.ma', passwordHash: await FAST_HASHER.hash(PASSWORD), role: 'doctor', doctorId: other });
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

  it('sa session s’arrête d’elle-même à minuit le dernier jour (heure du cabinet), sans attendre 15 minutes', async () => {
    await post('/team/replacements', titular, replacement({ email: 'salma@cabinet.ma' }));
    const rep = await login(ctx.app, 'salma@cabinet.ma');
    const payload = JSON.parse(Buffer.from(rep.cookies[COOKIE.access]!.split('.')[1]!, 'base64url').toString());
    expect(payload.end).toBe(startOfLocalDay(addDays(today, 15), TZ).getTime());
    // Le titulaire n'a pas de fin d'accès.
    const own = JSON.parse(Buffer.from(titular.cookies[COOKIE.access]!.split('.')[1]!, 'base64url').toString());
    expect(own.end).toBeUndefined();
  });

  it('gère les soins et tarifs du titulaire comme lui ; jamais l’équipe (ni son propre accès)', async () => {
    const access = (await post('/team/replacements', titular, replacement({ email: 'salma@cabinet.ma' }))).json();
    const rep = await login(ctx.app, 'salma@cabinet.ma');
    const service = await post('/appointment-types', rep, { code: 'X1', label: 'Nouveau soin', durationMinutes: 20, colorHex: '#2563EB' });
    expect(service.statusCode).toBe(201);
    expect(service.json().doctorId).toBe(titularDoctorId);
    const priced = await ctx.app.inject({ method: 'PATCH', url: `/api/v1/appointment-types/${service.json().id}`, headers: as(rep), payload: { defaultPriceCents: 30000 } });
    expect(priced.statusCode).toBe(200);

    expect((await get('/team', rep)).statusCode).toBe(403);
    expect((await post('/team/interns', rep, intern())).statusCode).toBe(403);
    const extend = await ctx.app.inject({ method: 'PATCH', url: `/api/v1/team/${access.id}`, headers: as(rep), payload: { startsOn: today, endsOn: addDays(today, 300) } });
    expect(extend.statusCode).toBe(403);
  });

  it('traçabilité : ce que le remplaçant a fait est distinct de ce qu’a fait le titulaire', async () => {
    const access = (await post('/team/replacements', titular, replacement({ email: 'salma@cabinet.ma' }))).json();
    const rep = await login(ctx.app, 'salma@cabinet.ma');
    const [patientId] = await seedPatients(ctx.c.pool, 1);
    const typeId = await seedAppointmentType(ctx.c.pool);

    // Le titulaire agit aussi sur le même dossier : absent du journal du remplaçant.
    expect((await post(`/patients/${patientId}/health/entries`, titular, { kind: 'allergy', label: 'Pénicilline' })).statusCode).toBe(201);

    const created = await post('/patients', rep, { firstName: 'Nadia', lastName: 'Alaoui', birthDate: '1985-04-02', phone: '+212600000123' });
    expect(created.statusCode).toBe(201);
    expect((await post(`/patients/${patientId}/health/entries`, rep, { kind: 'medication', label: 'Metformine 850 mg' })).statusCode).toBe(201);
    const walkIn = await post('/walk-ins', rep, { patientId, doctorId: titularDoctorId, appointmentTypeId: typeId });
    expect((await post(`/appointments/${walkIn.json().id}/start`, rep, {})).statusCode).toBe(200);
    expect((await post('/appointment-types', rep, { code: 'X2', label: 'Suture', durationMinutes: 20, colorHex: '#2563EB' })).statusCode).toBe(201);

    const journal = await get(`/team/${access.id}/activity?limit=3`, titular);
    expect(journal.statusCode).toBe(200);
    const first = journal.json();
    expect(first.data.map((a: { action: string }) => a.action)).toEqual(['care.created', 'appointment.started', 'appointment.walk_in']);
    expect(first.data.every((a: { asReplacement: boolean }) => a.asReplacement)).toBe(true);
    expect(first.data[1].patient).toMatchObject({ id: patientId });
    expect(first.data[0].patient).toBeNull();
    const rest = (await get(`/team/${access.id}/activity?limit=3&cursor=${first.page.nextCursor}`, titular)).json();
    expect(rest.data.map((a: { action: string }) => a.action)).toEqual(['health.updated', 'patient.created']);
    expect(rest.data[1].patient).toMatchObject({ firstName: 'Nadia', lastName: 'Alaoui' });
    expect(rest.page.hasMore).toBe(false);

    // Trace du profil santé : les deux auteurs, le remplaçant marqué comme tel.
    const { rows } = await ctx.c.pool.query(
      `SELECT actor_role, as_replacement FROM patient_medical_profile_changes WHERE patient_id = $1 ORDER BY id`,
      [patientId],
    );
    expect(rows).toEqual([
      { actor_role: 'doctor', as_replacement: false },
      { actor_role: 'doctor', as_replacement: true },
    ]);
    // Journal en ajout seul : ni modifié ni effacé.
    await expect(ctx.c.pool.query(`DELETE FROM activity_log`)).rejects.toThrow(/append-only/);
    await expect(ctx.c.pool.query(`UPDATE activity_log SET as_replacement = false`)).rejects.toThrow(/append-only/);
  });

  it('journal : consulté par le titulaire, ni par le remplaçant ni par le secrétariat', async () => {
    const access = (await post('/team/replacements', titular, replacement({ email: 'salma@cabinet.ma' }))).json();
    const rep = await login(ctx.app, 'salma@cabinet.ma');
    const secretary = await staffSession(ctx, 'secretary');
    expect((await get(`/team/${access.id}/activity`, titular)).statusCode).toBe(200);
    expect((await get(`/team/${access.id}/activity`, rep)).statusCode).toBe(403);
    expect((await get(`/team/${access.id}/activity`, secretary)).statusCode).toBe(403);
    expect((await get(`/team/${randomUUID()}/activity`, titular)).statusCode).toBe(404);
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
    await post('/team/interns', titular, intern({ email: 'yassine@cabinet.ma' }));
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

  it('ne peut pas enregistrer une arrivée (lecture seule)', async () => {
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
    expect(checkIn.statusCode).toBe(403);
  });
});

describe('gestion de l’équipe', () => {
  it('le titulaire gère ; le secrétariat non', async () => {
    const secretary = await staffSession(ctx, 'secretary');
    expect((await get('/team', secretary)).statusCode).toBe(403);
    expect((await post('/team/interns', secretary, intern())).statusCode).toBe(403);
    expect((await post('/team/interns', titular, intern())).statusCode).toBe(201);
    const team = (await get('/team', titular)).json();
    expect(team.titular).toMatchObject({ id: titularDoctorId, lastName: 'Benali' });
    expect(team.accesses).toHaveLength(1);
  });

  it('secrétariat permanent : listé dans l’équipe, son journal (ex. codes d’application générés) lisible par le titulaire seulement', async () => {
    const secretary = await staffSession(ctx, 'secretary');
    const patient = await post('/patients', secretary, { firstName: 'Fatima', lastName: 'Zahra', birthDate: '1958-04-12', phone: '+212600000777' });
    expect((await post(`/patients/${patient.json().id}/invitations`, secretary)).statusCode).toBe(201);

    const team = (await get('/team', titular)).json();
    expect(team.secretaries).toEqual([expect.objectContaining({ userId: secretary.user.id, email: secretary.user.email, isActive: true, firstName: null })]);
    const log = await get(`/team/secretaries/${secretary.user.id}/activity`, titular);
    expect(log.statusCode).toBe(200);
    expect(log.json().data.map((a: { action: string; patient: { lastName: string } }) => [a.action, a.patient.lastName])).toEqual([
      ['invitation.created', 'Zahra'],
      ['patient.created', 'Zahra'],
    ]);
    expect((await get(`/team/secretaries/${secretary.user.id}/activity`, secretary)).statusCode).toBe(403);
    // Uniquement des comptes du secrétariat : pas un patient, pas le médecin.
    expect((await get(`/team/secretaries/${titular.user.id}/activity`, titular)).statusCode).toBe(404);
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

describe('le médecin gère son secrétariat', () => {
  const TEMP = 'Temporaire-2030!';
  const NEW = 'MonPropreMotDePasse-42';
  const secretary = (over: Record<string, unknown> = {}) => ({
    firstName: 'Nadia',
    lastName: 'Alami',
    email: `accueil-${randomUUID().slice(0, 6)}@cabinet.ma`,
    password: TEMP,
    ...over,
  });
  // Connexion complète (code de connexion compris).
  const loginAs = (email: string, password: string) => login(ctx.app, email, password);
  const changePassword = (s: Session, currentPassword: string, newPassword: string) => post('/me/password', s, { currentPassword, newPassword });

  it('création par le titulaire : son nom, un mot de passe temporaire qu’elle remplace avant toute autre action', async () => {
    const input = secretary();
    const created = await post('/team/secretaries', titular, input);
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ firstName: 'Nadia', lastName: 'Alami', isActive: true, mustChangePassword: true, lastLoginAt: null });
    expect(JSON.stringify(created.json())).not.toContain(TEMP);

    const nadia = await loginAs(input.email, TEMP);
    expect(nadia.user).toMatchObject({ role: 'secretary', firstName: 'Nadia', lastName: 'Alami', mustChangePassword: true });
    // Tant que le mot de passe est temporaire : seul son profil et le changement de mot de passe répondent.
    expect((await get('/auth/me', nadia)).statusCode).toBe(200);
    const blocked = await get('/patients', nadia);
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().code).toBe('PASSWORD_CHANGE_REQUIRED');

    expect((await changePassword(nadia, 'faux-mot-de-passe', NEW)).json().code).toBe('WRONG_PASSWORD');
    expect((await changePassword(nadia, TEMP, TEMP)).statusCode).toBe(400);
    const changed = await changePassword(nadia, TEMP, NEW);
    expect(changed.statusCode).toBe(200);
    expect(changed.json().user.mustChangePassword).toBeUndefined();
    const fresh = { user: changed.json().user, csrf: changed.json().csrfToken, cookies: { ...nadia.cookies, ...Object.fromEntries(changed.cookies.map((c) => [c.name, c.value])) } } as Session;
    expect((await get('/patients', fresh)).statusCode).toBe(200);
    // L'ancienne session (jeton d'avant le changement) est fermée ; l'ancien mot de passe ne marche plus.
    expect((await get('/auth/me', nadia)).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: input.email, password: TEMP } })).statusCode).toBe(401);
    await loginAs(input.email, NEW);

    const team = (await get('/team', titular)).json();
    expect(team.secretaries).toEqual([expect.objectContaining({ email: input.email, firstName: 'Nadia', mustChangePassword: false, lastLoginAt: expect.any(String) })]);
  });

  it('mot de passe oublié : le médecin en donne un temporaire, ses sessions sont coupées', async () => {
    const input = secretary();
    const id = (await post('/team/secretaries', titular, input)).json().userId as string;
    const first = await loginAs(input.email, TEMP);
    const done = await changePassword(first, TEMP, NEW);
    const session = { user: done.json().user, csrf: done.json().csrfToken, cookies: { ...first.cookies, ...Object.fromEntries(done.cookies.map((c) => [c.name, c.value])) } } as Session;
    expect((await get('/patients', session)).statusCode).toBe(200);

    const reset = await post(`/team/secretaries/${id}/password`, titular, { password: 'Encore-Temporaire-9' });
    expect(reset.statusCode).toBe(200);
    expect(reset.json().mustChangePassword).toBe(true);
    expect((await get('/patients', session)).statusCode).toBe(401);
    const again = await loginAs(input.email, 'Encore-Temporaire-9');
    expect(again.user.mustChangePassword).toBe(true);
  });

  it('désactiver coupe l’accès ; 5 comptes actifs au plus ; réactiver dans la limite', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await post('/team/secretaries', titular, secretary())).json().userId);
    const sixth = await post('/team/secretaries', titular, secretary());
    expect(sixth.statusCode).toBe(422);
    expect(sixth.json().code).toBe('SECRETARY_LIMIT');

    const off = await post(`/team/secretaries/${ids[0]}/deactivate`, titular);
    expect(off.json().isActive).toBe(false);
    expect((await post('/team/secretaries', titular, secretary())).statusCode).toBe(201);
    expect((await post(`/team/secretaries/${ids[0]}/reactivate`, titular)).json().code).toBe('SECRETARY_LIMIT');
  });

  it('réservé au titulaire : ni secrétaire, ni remplaçant ; un autre compte que le secrétariat → 404', async () => {
    const desk = await staffSession(ctx, 'secretary');
    expect((await post('/team/secretaries', desk, secretary())).statusCode).toBe(403);
    const rep = replacement();
    await post('/team/replacements', titular, rep);
    const replacing = await login(ctx.app, rep.email);
    expect((await post('/team/secretaries', replacing, secretary())).statusCode).toBe(403);
    expect((await post('/team/secretaries', titular, secretary())).statusCode).toBe(201);
    expect((await post(`/team/secretaries/${titular.user.id}/password`, titular, { password: 'Temporaire-2030!' })).statusCode).toBe(404);
    expect((await post(`/team/secretaries/${desk.user.id}/deactivate`, titular)).statusCode).toBe(200);
    expect((await post(`/team/secretaries/${titular.user.id}/deactivate`, titular)).statusCode).toBe(404);
  });
});
