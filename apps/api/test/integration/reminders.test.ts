/**
 * Rappels J-1 / H-2 par email, tous les flux, avec une horloge contrôlée.
 * Médecin à Paris ; RDV le dimanche 20 janvier 2030 à 10:00 (09:00 UTC).
 * J-1 dû le 19 à 09:00 UTC ; H-2 dû le 20 à 07:00 UTC.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Clock } from '../../src/common/clock';
import { COOKIE } from '../../src/http/cookies';
import { createReminderDispatcher } from '../../src/modules/reminders/create-dispatcher';
import type { ReminderDispatcher } from '../../src/modules/reminders/reminder-dispatcher';
import {
  as,
  createTestContext,
  registerPatient,
  resetState,
  seedAppointmentType,
  seedDoctor,
  seedPatients,
  seedSlots,
  type Session,
  staffSession,
  type TestContext,
} from './helpers';

const START = new Date('2030-01-20T09:00:00Z');
const DAY_BEFORE = new Date('2030-01-19T09:00:00Z');
const TWO_HOURS_BEFORE = new Date('2030-01-20T07:00:00Z');

let current = new Date('2030-01-15T08:00:00Z');
const clock: Clock = { now: () => current };
const at = (d: Date | string) => {
  current = new Date(d);
};

let ctx: TestContext;
let dispatcher: ReminderDispatcher;
let doctorId: string;
let typeId: string;
let slotId: string;
let secretary: Session;

beforeAll(async () => {
  ctx = await createTestContext({}, { clock });
  dispatcher = createReminderDispatcher(ctx.c);
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  at('2030-01-15T08:00:00Z');
  await resetState(ctx);
  ctx.email.sent.length = 0;
  ctx.email.failNext = 0;
  ctx.email.rejected.clear();
  doctorId = await seedDoctor(ctx.c.pool, 'Europe/Paris');
  typeId = await seedAppointmentType(ctx.c.pool);
  [slotId] = await seedSlots(ctx.c.pool, doctorId, START, 1) as [string];
  secretary = await staffSession(ctx, 'secretary');
});

// --- utilitaires -----------------------------------------------------------------------

async function bookAs(patient: Session, patientId?: string, slot = slotId): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/appointments',
    headers: as(patient),
    payload: { slotId: slot, appointmentTypeId: typeId, idempotencyKey: randomUUID(), ...(patientId ? { patientId } : {}) },
  });
  if (res.statusCode !== 201) throw new Error(`réservation → ${res.statusCode} ${res.body}`);
  return res.json().id;
}

async function deskPatient(email: string | null, names = { firstName: 'Fatima', lastName: 'Zahra' }): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/patients',
    headers: as(secretary),
    payload: { ...names, birthDate: '1958-04-12', phone: '+212600000777', ...(email ? { email } : {}) },
  });
  return res.json().id;
}

const deskBook = (patientId: string, slot = slotId) =>
  ctx.c.services.booking.book({ patientId, slotId: slot, appointmentTypeId: typeId, idempotencyKey: randomUUID(), source: 'desk' }).then((r) => r.appointment.id);

const reminders = async (appointmentId: string) =>
  (await ctx.app.inject({ method: 'GET', url: `/api/v1/appointments/${appointmentId}/reminders`, headers: as(secretary) })).json().data as {
    kind: string;
    status: string;
    dueAt: string;
    attempts: number;
    emailRecipients: number | null;
    skipReason: string | null;
  }[];

/** Jeton d'action extrait du lien de l'email. */
function linkToken(html: string, label: 'confirm' | 'cancel'): string {
  const hrefs = [...html.matchAll(/href="([^"]+action\?token=[^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&'));
  const href = label === 'confirm' ? hrefs.find((_, i) => i === 0 && hrefs.length === 2) : hrefs.at(-1);
  if (!href) throw new Error(`lien ${label} introuvable`);
  return decodeURIComponent(new URL(href).searchParams.get('token')!);
}
const preview = (token: string) => ctx.app.inject({ method: 'GET', url: `/api/v1/appointment-actions?token=${encodeURIComponent(token)}` });
const apply = (token: string) => ctx.app.inject({ method: 'POST', url: '/api/v1/appointment-actions', payload: { token } });

// --- planification ---------------------------------------------------------------------

describe('planification à la réservation', () => {
  it('RDV dans 5 jours : rappels J-1 et H-2 créés avec le RDV, aux heures exactes', async () => {
    const id = await bookAs(await registerPatient(ctx.app));
    expect(await reminders(id)).toMatchObject([
      { kind: 'day_before', status: 'pending', dueAt: DAY_BEFORE.toISOString() },
      { kind: 'two_hours_before', status: 'pending', dueAt: TWO_HOURS_BEFORE.toISOString() },
    ]);
  });

  it('réservation la veille au soir : seulement H-2 ; réservation 90 min avant : aucun rappel', async () => {
    at('2030-01-19T20:00:00Z');
    const lateId = await bookAs(await registerPatient(ctx.app));
    expect((await reminders(lateId)).map((r) => r.kind)).toEqual(['two_hours_before']);

    const [slot2] = await seedSlots(ctx.c.pool, doctorId, new Date('2030-01-19T21:30:00Z'), 1);
    const [patientId] = await seedPatients(ctx.c.pool, 1);
    const lastMinute = await deskBook(patientId!, slot2!);
    expect(await reminders(lastMinute)).toEqual([]);
  });

  it('un walk-in (déjà présent) n’a pas de rappel', async () => {
    at('2030-01-20T08:00:00Z');
    const [patientId] = await seedPatients(ctx.c.pool, 1);
    const id = (await ctx.app.inject({ method: 'POST', url: '/api/v1/walk-ins', headers: as(secretary), payload: { patientId, doctorId, appointmentTypeId: typeId } })).json().id;
    expect(await reminders(id)).toEqual([]);
  });
});

// --- envoi -------------------------------------------------------------------------------

describe('envoi', () => {
  it('rien avant l’heure ; J-1 envoyé à l’heure, une seule fois ; puis H-2', async () => {
    const patient = await registerPatient(ctx.app, { firstName: 'Amina' });
    const id = await bookAs(patient);

    at(new Date(DAY_BEFORE.getTime() - 60_000));
    await dispatcher.tick();
    expect(ctx.email.sent).toHaveLength(0);

    at(DAY_BEFORE);
    expect(await dispatcher.tick()).toBe(1);
    expect(await dispatcher.tick()).toBe(0); // pas de doublon
    expect(ctx.email.sent).toHaveLength(1);
    const [j1] = ctx.email.sent;
    expect(j1).toMatchObject({ to: patient.user.email, subject: 'Rappel : rendez-vous de Amina demain à 10:00 avec Dr Alaoui' });
    expect(j1!.html).toContain('https://app.cura.test/rendez-vous/action?token=');
    expect((await reminders(id))[0]).toMatchObject({ status: 'sent', emailRecipients: 1, pushRecipients: 0, attempts: 1 });

    at(TWO_HOURS_BEFORE);
    await dispatcher.tick();
    expect(ctx.email.sent.map((m) => m.subject)).toEqual([
      'Rappel : rendez-vous de Amina demain à 10:00 avec Dr Alaoui',
      'Rappel : rendez-vous de Amina aujourd’hui à 10:00 avec Dr Alaoui',
    ]);
  });

  it('cabinet renseigné : adresse et liens d’itinéraire Google Maps / Waze dans le rappel', async () => {
    const patient = await registerPatient(ctx.app);
    await bookAs(patient);
    at(DAY_BEFORE);
    await dispatcher.tick();
    expect(ctx.email.sent[0]!.html).not.toContain('google.com/maps');

    await ctx.c.pool.query(
      `INSERT INTO doctor_profiles (doctor_id, cabinet_address, cabinet_city, latitude, longitude)
       VALUES ($1, '12 boulevard Zerktouni', 'Casablanca', 33.573109, -7.589843)`,
      [doctorId],
    );
    at(TWO_HOURS_BEFORE);
    await dispatcher.tick();
    const h2 = ctx.email.sent[1]!;
    expect(h2.text).toContain('Adresse : 12 boulevard Zerktouni, Casablanca');
    expect(h2.text).toContain('Itinéraire : Google Maps https://www.google.com/maps/dir/?api=1&destination=33.573109,-7.589843');
    expect(h2.html).toContain('href="https://waze.com/ul?ll=33.573109,-7.589843&amp;navigate=yes"');
  });

  it('patient couvert par la CNSS : le rappel lui dit d’apporter sa carte et sa feuille de soins', async () => {
    const patient = await registerPatient(ctx.app);
    await ctx.app.inject({ method: 'PATCH', url: '/api/v1/patients/me', headers: as(patient), payload: { coverage: 'cnss' } });
    await bookAs(patient);
    at(DAY_BEFORE);
    await dispatcher.tick();
    expect(ctx.email.sent[0]!.text).toContain('N’oubliez pas votre carte CNSS (AMO) et votre feuille de soins.');
  });

  it('enfant d’un compte famille : c’est le papa qui reçoit le rappel, au prénom de l’enfant', async () => {
    const papa = await registerPatient(ctx.app);
    const child = (
      await ctx.app.inject({ method: 'POST', url: '/api/v1/me/family', headers: as(papa), payload: { firstName: 'Yasmine', lastName: 'Amrani', birthDate: '2016-05-10', relationship: 'child' } })
    ).json().patient.id;
    await bookAs(papa, child);
    at(DAY_BEFORE);
    await dispatcher.tick();
    expect(ctx.email.sent).toHaveLength(1);
    expect(ctx.email.sent[0]).toMatchObject({ to: papa.user.email });
    expect(ctx.email.sent[0]!.subject).toContain('rendez-vous de Yasmine');
  });

  it('patient sans application : l’email noté au guichet est utilisé ; sans email → « no_recipient »', async () => {
    const withEmail = await deskPatient('fatima@exemple.ma');
    const id1 = await deskBook(withEmail);
    const [slot2] = await seedSlots(ctx.c.pool, doctorId, new Date('2030-01-20T10:00:00Z'), 1);
    const withoutEmail = await deskPatient(null, { firstName: 'Hajja', lastName: 'Sansmail' });
    const id2 = await deskBook(withoutEmail, slot2!);

    at('2030-01-19T10:00:00Z');
    await dispatcher.tick();
    expect(ctx.email.sent.map((m) => m.to)).toEqual(['fatima@exemple.ma']);
    expect((await reminders(id1))[0]!.status).toBe('sent');
    expect((await reminders(id2))[0]).toMatchObject({ status: 'skipped', skipReason: 'no_recipient' });
  });

  it('même adresse sur le compte et le dossier : un seul email ; compte désactivé : exclu', async () => {
    const patient = await registerPatient(ctx.app, { email: 'same@cura.test' });
    await ctx.c.pool.query(`UPDATE patients SET email = 'SAME@cura.test' WHERE id = $1`, [patient.user.patientId]);
    await bookAs(patient);
    at(DAY_BEFORE);
    await dispatcher.tick();
    expect(ctx.email.sent.map((m) => m.to)).toEqual(['same@cura.test']);

    ctx.email.sent.length = 0;
    await ctx.c.pool.query(`UPDATE users SET is_active = false WHERE id = $1`, [patient.user.id]);
    await ctx.c.pool.query(`UPDATE patients SET email = NULL WHERE id = $1`, [patient.user.patientId]);
    at(TWO_HOURS_BEFORE);
    await dispatcher.tick();
    expect(ctx.email.sent).toHaveLength(0);
  });

  it('RDV annulé : rappels annulés, rien n’est envoyé', async () => {
    const patient = await registerPatient(ctx.app);
    const id = await bookAs(patient);
    await ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${id}/cancel`, headers: as(patient) });
    expect((await reminders(id)).map((r) => r.status)).toEqual(['cancelled', 'cancelled']);
    at(TWO_HOURS_BEFORE);
    await dispatcher.tick();
    expect(ctx.email.sent).toHaveLength(0);
  });

  it('patient déjà arrivé au cabinet avant H-2 : pas de rappel inutile', async () => {
    const [patientId] = await seedPatients(ctx.c.pool, 1);
    await ctx.c.pool.query(`UPDATE patients SET email = 'arrive@cura.test' WHERE id = $1`, [patientId]);
    const id = await deskBook(patientId!);
    at('2030-01-20T06:30:00Z');
    await ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${id}/check-in`, headers: as(secretary) });
    at(TWO_HOURS_BEFORE);
    await dispatcher.tick();
    const h2 = (await reminders(id)).find((r) => r.kind === 'two_hours_before');
    expect(h2).toMatchObject({ status: 'skipped', skipReason: 'appointment_inactive' });
    expect(ctx.email.sent.filter((m) => m.subject.includes('aujourd’hui'))).toHaveLength(0);
  });

  it('serveur arrêté pendant des heures : un rappel traité après le début du RDV est abandonné (« too_late »)', async () => {
    const id = await bookAs(await registerPatient(ctx.app));
    at('2030-01-20T09:30:00Z');
    await dispatcher.tick();
    expect(ctx.email.sent).toHaveLength(0);
    expect((await reminders(id)).map((r) => r.skipReason)).toEqual(['too_late', 'too_late']);
  });
});

// --- résilience ---------------------------------------------------------------------------

describe('résilience de l’envoi', () => {
  it('panne SMTP passagère : nouvel essai 1 min plus tard, puis envoi', async () => {
    const id = await bookAs(await registerPatient(ctx.app));
    at(DAY_BEFORE);
    ctx.email.failNext = 1;
    await dispatcher.tick();
    expect((await reminders(id))[0]).toMatchObject({ status: 'pending', attempts: 1, dueAt: new Date(DAY_BEFORE.getTime() + 60_000).toISOString() });

    await dispatcher.tick(); // trop tôt pour le nouvel essai
    expect(ctx.email.sent).toHaveLength(0);
    at(new Date(DAY_BEFORE.getTime() + 60_000));
    await dispatcher.tick();
    expect(ctx.email.sent).toHaveLength(1);
    expect((await reminders(id))[0]).toMatchObject({ status: 'sent', attempts: 2 });
  });

  it('panne durable : abandon après 5 essais (« failed »), erreur conservée', async () => {
    const id = await bookAs(await registerPatient(ctx.app));
    at(DAY_BEFORE);
    ctx.email.failNext = 100;
    for (let i = 0; i < 6; i++) {
      await dispatcher.tick();
      at(new Date(current.getTime() + 60 * 60_000));
    }
    const j1 = (await reminders(id))[0]!;
    expect(j1).toMatchObject({ status: 'failed', attempts: 5 });
    const { rows } = await ctx.c.pool.query(`SELECT last_error FROM appointment_reminders WHERE appointment_id = $1 AND kind = 'day_before'`, [id]);
    expect(rows[0].last_error).toContain('SMTP indisponible');
  });

  it('un destinataire refusé n’empêche pas les autres (et pas de renvoi aux autres)', async () => {
    const papa = await registerPatient(ctx.app);
    const child = (
      await ctx.app.inject({ method: 'POST', url: '/api/v1/me/family', headers: as(papa), payload: { firstName: 'Adam', lastName: 'Amrani', birthDate: '2019-09-02', relationship: 'child' } })
    ).json().patient.id;
    await ctx.c.pool.query(`UPDATE patients SET email = 'maman@cura.test' WHERE id = $1`, [child]);
    const id = await bookAs(papa, child);
    ctx.email.rejected.add('maman@cura.test');
    at(DAY_BEFORE);
    await dispatcher.tick();
    expect(ctx.email.sent.map((m) => m.to)).toEqual([papa.user.email]);
    expect((await reminders(id))[0]).toMatchObject({ status: 'sent', emailRecipients: 1 });
  });

  it('worker arrêté en plein envoi : le bail expire et le rappel est repris', async () => {
    const id = await bookAs(await registerPatient(ctx.app));
    await ctx.c.pool.query(
      `UPDATE appointment_reminders SET status = 'sending', lease_until = $2 WHERE appointment_id = $1 AND kind = 'day_before'`,
      [id, new Date(DAY_BEFORE.getTime() + 5 * 60_000)],
    );
    at(new Date(DAY_BEFORE.getTime() + 60_000)); // bail encore valide
    await dispatcher.tick();
    expect(ctx.email.sent).toHaveLength(0);
    at(new Date(DAY_BEFORE.getTime() + 6 * 60_000)); // bail expiré
    await dispatcher.tick();
    expect(ctx.email.sent).toHaveLength(1);
  });

  it('deux workers en parallèle (deux serveurs) : chaque rappel envoyé exactement une fois', async () => {
    const slots = await seedSlots(ctx.c.pool, doctorId, new Date('2030-01-20T11:00:00Z'), 30);
    const patients = await seedPatients(ctx.c.pool, 30);
    await ctx.c.pool.query(`UPDATE patients SET email = 'p' || substr(id::text, 1, 8) || '@cura.test' WHERE id = ANY($1)`, [patients]);
    for (let i = 0; i < 30; i++) await deskBook(patients[i]!, slots[i]!);

    const second = createReminderDispatcher(ctx.c);
    at('2030-01-19T21:00:00Z'); // après les 30 échéances J-1 (créneaux de 11:00 à 20:40 UTC le 20)
    await Promise.all([dispatcher.tick(), second.tick(), dispatcher.tick(), second.tick()]);
    expect(ctx.email.sent).toHaveLength(30);
    expect(new Set(ctx.email.sent.map((m) => m.to)).size).toBe(30);
  });
});

// --- actions depuis l'email -------------------------------------------------------------

describe('« Confirmer » et « Annuler » depuis l’email', () => {
  /** RDV saisi par le CABINET : c'est au patient de confirmer (un RDV qu'il a pris lui-même l'est déjà). */
  async function emailFor(patient: Session): Promise<{ id: string; html: string }> {
    const id = await bookAs(secretary, patient.user.patientId!);
    at(DAY_BEFORE);
    await dispatcher.tick();
    return { id, html: ctx.email.sent.at(-1)!.html };
  }

  it('RDV pris par le patient lui-même : déjà confirmé, le rappel ne propose pas « Confirmer »', async () => {
    const id = await bookAs(await registerPatient(ctx.app));
    const { rows } = await ctx.c.pool.query(`SELECT status, confirmed_at FROM appointments WHERE id = $1`, [id]);
    expect(rows[0]).toMatchObject({ status: 'confirmed', confirmed_at: expect.any(Date) });
    at(DAY_BEFORE);
    await dispatcher.tick();
    const html = ctx.email.sent.at(-1)!.html;
    expect(html).not.toContain('Confirmer ma présence');
    expect(html).toContain('Annuler');
  });

  it('ouvrir le lien n’agit pas (antivirus de messagerie) : la page affiche d’abord le récapitulatif', async () => {
    const patient = await registerPatient(ctx.app, { firstName: 'Amina' });
    const { id, html } = await emailFor(patient);
    const res = await preview(linkToken(html, 'confirm'));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      action: 'confirm',
      canApply: true,
      reason: null,
      appointment: { id, status: 'scheduled', patientFirstName: 'Amina', doctorName: 'Dr Alaoui', timezone: 'Europe/Paris' },
    });
    const { rows } = await ctx.c.pool.query(`SELECT status FROM appointments WHERE id = $1`, [id]);
    expect(rows[0].status).toBe('scheduled'); // rien n'a changé
  });

  it('confirmer : RDV confirmé, tracé (auteur : lien d’email), diffusé ; second clic sans effet', async () => {
    const { id, html } = await emailFor(await registerPatient(ctx.app));
    const token = linkToken(html, 'confirm');
    const first = await apply(token);
    expect(first.json()).toEqual({ action: 'confirm', status: 'confirmed', alreadyDone: false });
    expect((await apply(token)).json()).toEqual({ action: 'confirm', status: 'confirmed', alreadyDone: true });
    expect((await preview(token)).json()).toMatchObject({ canApply: false, reason: 'Votre présence est déjà confirmée.' });

    const history = await ctx.c.pool.query(`SELECT to_status, actor_user_id FROM appointment_status_changes WHERE appointment_id = $1 ORDER BY id`, [id]);
    expect(history.rows.at(-1)).toEqual({ to_status: 'confirmed', actor_user_id: null });
    const events = await ctx.c.pool.query(`SELECT event_type FROM outbox_events ORDER BY id DESC LIMIT 1`);
    expect(events.rows[0].event_type).toBe('appointment.status_changed');
    // Clic dans l'email = action du patient : le cabinet est prévenu.
    const notif = await ctx.c.pool.query(`SELECT audience, kind FROM notifications ORDER BY id DESC LIMIT 1`);
    expect(notif.rows[0]).toEqual({ audience: 'cabinet', kind: 'confirmed_by_patient' });

    // Le rappel H-2 suivant n'affiche plus de bouton « Confirmer ».
    at(TWO_HOURS_BEFORE);
    await dispatcher.tick();
    expect(ctx.email.sent.at(-1)!.html).not.toContain('Confirmer ma présence');
  });

  it('annuler : RDV annulé, rappel H-2 annulé, et le créneau redevient réservable par un autre patient', async () => {
    const { id, html } = await emailFor(await registerPatient(ctx.app));
    const token = linkToken(html, 'cancel');
    expect((await apply(token)).json()).toEqual({ action: 'cancel', status: 'cancelled', alreadyDone: false });
    expect((await apply(token)).json().alreadyDone).toBe(true);
    expect((await reminders(id)).find((r) => r.kind === 'two_hours_before')!.status).toBe('cancelled');
    await expect(bookAs(await registerPatient(ctx.app))).resolves.toBeTruthy();
  });

  it('confirmer un RDV annulé entre-temps → 409 avec un message clair', async () => {
    const patient = await registerPatient(ctx.app);
    const { id, html } = await emailFor(patient);
    await ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${id}/cancel`, headers: as(patient) });
    const res = await apply(linkToken(html, 'confirm'));
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'APPOINTMENT_CANCELLED', message: 'Ce rendez-vous a été annulé.' });
  });

  it('annuler alors que le patient est déjà en salle d’attente → 422 explicite', async () => {
    const { id, html } = await emailFor(await registerPatient(ctx.app));
    at('2030-01-20T08:30:00Z');
    await ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${id}/check-in`, headers: as(secretary) });
    const res = await apply(linkToken(html, 'cancel'));
    expect(res.statusCode).toBe(422);
    expect(res.json().message).toContain('n’est plus modifiable en ligne');
  });

  it('lien expiré → 410 ; lien falsifié ou jeton de session → 400 ; mal formé → 400', async () => {
    const id = await bookAs(await registerPatient(ctx.app));
    const expired = ctx.c.actionTokens.sign(id, 'cancel', new Date(Date.now() - 1000));
    const res = await apply(expired);
    expect(res.statusCode).toBe(410);
    expect(res.json().code).toBe('LINK_EXPIRED');

    const patient = await registerPatient(ctx.app);
    expect((await apply(patient.cookies[COOKIE.access]!)).json().code).toBe('INVALID_LINK');
    const valid = ctx.c.actionTokens.sign(id, 'cancel', new Date(Date.now() + 3_600_000));
    const tampered = `${valid.slice(0, -4)}AAAA`;
    expect((await apply(tampered)).statusCode).toBe(400);
    expect((await apply('<script>')).statusCode).toBe(400);
  });
});

// --- scénario réel de bout en bout --------------------------------------------------------

describe('scénario complet', () => {
  it('patient du guichet sans email → s’inscrit dans l’app → dossiers rapprochés → reçoit le rappel J-1', async () => {
    const historical = await deskPatient(null);
    const id = await deskBook(historical);

    await registerPatient(ctx.app, { firstName: 'Fatima', lastName: 'Zahra', birthDate: '1958-04-12', email: 'fatima.app@cura.test' });
    const request = (await ctx.app.inject({ method: 'GET', url: '/api/v1/patient-link-requests', headers: as(secretary) })).json().data[0];
    expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/patient-link-requests/${request.id}/approve`, headers: as(secretary) })).statusCode).toBe(200);

    at(DAY_BEFORE);
    await dispatcher.tick();
    expect(ctx.email.sent.map((m) => m.to)).toEqual(['fatima.app@cura.test']);
    expect(ctx.email.sent[0]!.subject).toContain('Fatima');
    expect((await reminders(id))[0]!.status).toBe('sent');
  });

  it('suivi des rappels : réservé au personnel', async () => {
    const patient = await registerPatient(ctx.app);
    const id = await bookAs(patient);
    const res = await ctx.app.inject({ method: 'GET', url: `/api/v1/appointments/${id}/reminders`, headers: as(patient) });
    expect(res.statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'GET', url: `/api/v1/appointments/${randomUUID()}/reminders`, headers: as(secretary) })).statusCode).toBe(404);
  });
});
