/**
 * Temps réel de bout en bout : vrai serveur HTTP, vraies connexions WebSocket,
 * adaptateur Redis réel, relais de l'outbox exécuté de façon déterministe (tick()).
 */
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { io as connectClient, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { REALTIME_PATH, type RealtimeEnvelope, RealtimeEnvelope as EnvelopeSchema, type SubscribeAck } from '@cura/shared';
import { AccessTokenService } from '../../src/common/security/tokens';
import { COOKIE } from '../../src/http/cookies';
import { createOutboxRelay } from '../../src/modules/realtime/create-relay';
import { OutboxRelay } from '../../src/modules/realtime/outbox.relay';
import type { OutboxRecord } from '../../src/modules/realtime/outbox.repository';
import {
  as,
  PASSWORD,
  createTestContext,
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

const ALLOWED_ORIGIN = 'http://localhost:5173';
let ctx: TestContext;
let baseUrl: string;
let relay: OutboxRelay;
let doctorId: string;
let typeId: string;
let slots: string[];
const sockets: Socket[] = [];

beforeAll(async () => {
  ctx = await createTestContext();
  await ctx.app.listen({ host: '127.0.0.1', port: 0 });
  baseUrl = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
  relay = createOutboxRelay(ctx.c, ctx.app);
});
afterAll(async () => {
  sockets.forEach((s) => s.close());
  await ctx.close();
});
beforeEach(async () => {
  sockets.splice(0).forEach((s) => s.close());
  await resetState(ctx);
  doctorId = await seedDoctor(ctx.c.pool);
  typeId = await seedAppointmentType(ctx.c.pool);
  slots = await seedSlots(ctx.c.pool, doctorId, tomorrowAt10(), 4);
});

// --- utilitaires -------------------------------------------------------------------

function connect(opts: { session?: Session; token?: string; origin?: string } = {}): Promise<Socket> {
  const headers: Record<string, string> = { origin: opts.origin ?? ALLOWED_ORIGIN };
  if (opts.session) headers.cookie = `${COOKIE.access}=${opts.session.cookies[COOKIE.access]}`;
  const socket = connectClient(baseUrl, {
    path: REALTIME_PATH,
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    extraHeaders: headers,
    auth: opts.token ? { token: opts.token } : {},
  });
  sockets.push(socket);
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (err) => reject(err));
  });
}

/** Collecte les événements reçus par une connexion. */
function collect(socket: Socket): RealtimeEnvelope[] {
  const received: RealtimeEnvelope[] = [];
  socket.onAny((_type: string, payload: RealtimeEnvelope) => received.push(payload));
  return received;
}

const emitWithAck = (socket: Socket, event: 'subscribe' | 'unsubscribe' | 'watch_availability' | 'unwatch_availability', payload: unknown) =>
  socket.timeout(2000).emitWithAck(event, payload) as Promise<SubscribeAck>;

/** Relaie l'outbox puis laisse le temps aux messages de traverser Redis. */
async function flush(): Promise<void> {
  await relay.tick();
  await new Promise((r) => setTimeout(r, 150));
}

async function patientBooks(patient: Session, slotIndex: number): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/appointments',
    headers: as(patient),
    payload: { slotId: slots[slotIndex], appointmentTypeId: typeId, idempotencyKey: randomUUID() },
  });
  expect(res.statusCode).toBe(201);
  return res.json().id;
}

// --- tests -------------------------------------------------------------------------

describe('authentification de la connexion', () => {
  /**
   * Régression (constatée dans un vrai navigateur) : un navigateur n'envoie un cookie qu'aux URL
   * situées sous son « Path ». Le cookie de session était limité à /api alors que la connexion
   * temps réel était sur /socket.io : jamais authentifiée hors des tests.
   */
  it('le navigateur envoie bien le cookie de session à l’adresse du temps réel', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: `rt-${Date.now()}@cura.test`, password: PASSWORD, firstName: 'Amina', lastName: 'Benali', birthDate: '1992-03-14', sex: 'F', phone: '+212600000001' } });
    const access = res.cookies.find((c) => c.name === COOKIE.access);
    expect(access?.path).toBeDefined();
    // Règle des navigateurs (RFC 6265, §5.1.4) : le chemin de la requête commence par le Path du cookie, suivi de « / ».
    expect(`${REALTIME_PATH}/`.startsWith(`${access!.path!.replace(/\/$/, '')}/`)).toBe(true);
  });

  it('refuse une connexion sans jeton ou avec un jeton falsifié', async () => {
    await expect(connect()).rejects.toThrow('UNAUTHORIZED');
    await expect(connect({ token: 'forged.jwt.token' })).rejects.toThrow('UNAUTHORIZED');
  });

  it('accepte le cookie httpOnly de session, ou un jeton explicite (client natif)', async () => {
    const patient = await registerPatient(ctx.app);
    await expect(connect({ session: patient })).resolves.toBeTruthy();
    await expect(connect({ token: patient.cookies[COOKIE.access] })).resolves.toBeTruthy();
  });

  it('refuse une Origin hors liste blanche, même avec un cookie valide (anti WebSocket hijacking)', async () => {
    const patient = await registerPatient(ctx.app);
    await expect(connect({ session: patient, origin: 'https://evil.example' })).rejects.toThrow();
  });

  it('application mobile sous Android : Origin = le serveur lui-même (quelle que soit son adresse) → acceptée', async () => {
    const patient = await registerPatient(ctx.app);
    // Le client WebSocket natif d'Android envoie l'adresse du serveur comme Origin (ici, IP:port du test).
    await expect(connect({ token: patient.cookies[COOKIE.access], origin: baseUrl })).resolves.toBeTruthy();
    // Même hôte mais autre port : un autre site, refusé.
    await expect(connect({ token: patient.cookies[COOKIE.access], origin: 'http://127.0.0.1:1' })).rejects.toThrow();
  });

  it('déconnecte à l’expiration du jeton en prévenant le client', async () => {
    const patient = await registerPatient(ctx.app);
    const shortLived = new AccessTokenService({
      secret: ctx.c.env.JWT_ACCESS_SECRET,
      issuer: ctx.c.env.JWT_ISSUER,
      audience: ctx.c.env.JWT_AUDIENCE,
      ttlSeconds: 1,
    }).sign({ sub: patient.user.id, role: 'patient', pid: patient.user.patientId, did: null });

    const socket = await connect({ token: shortLived });
    const expired = new Promise<void>((resolve) => socket.once('session.expired', () => resolve()));
    const disconnected = new Promise<string>((resolve) => socket.once('disconnect', resolve));
    await expired;
    expect(await disconnected).toBe('io server disconnect');
  });
});

describe('diffusion des événements', () => {
  it('le patient reçoit les événements de SES rendez-vous, et pas ceux des autres', async () => {
    const alice = await registerPatient(ctx.app);
    const bob = await registerPatient(ctx.app);
    const aliceEvents = collect(await connect({ session: alice }));
    const bobEvents = collect(await connect({ session: bob }));

    const id = await patientBooks(alice, 0);
    await flush();

    expect(aliceEvents.map((e) => [e.type, e.data.id])).toEqual([['appointment.booked', id]]);
    expect(bobEvents).toEqual([]);
    expect(EnvelopeSchema.safeParse(aliceEvents[0]).success).toBe(true);
  });

  it('le secrétariat s’abonne à l’agenda d’un médecin et suit la file en direct', async () => {
    const secretary = await staffSession(ctx, 'secretary');
    const socket = await connect({ session: secretary });
    const events = collect(socket);

    const before = await patientBooks(await registerPatient(ctx.app), 0);
    await flush();
    expect(events).toEqual([]); // pas encore abonné

    expect(await emitWithAck(socket, 'subscribe', { doctorId })).toEqual({ ok: true });
    const id = await patientBooks(await registerPatient(ctx.app), 1);
    await ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${before}/cancel`, headers: as(secretary) });
    await flush();

    expect(events.map((e) => [e.type, e.data.id])).toEqual([
      ['appointment.booked', id],
      ['appointment.cancelled', before],
    ]);
    // Réservé par le patient lui-même : déjà confirmé. Annulé par le secrétariat : pas d'alerte au cabinet.
    expect(events[1]!.data).toMatchObject({ previousStatus: 'confirmed', actor: 'cabinet' });
    expect(Number(events[1]!.id)).toBeGreaterThan(Number(events[0]!.id)); // identifiants croissants (déduplication)

    expect(await emitWithAck(socket, 'unsubscribe', { doctorId })).toEqual({ ok: true });
    await patientBooks(await registerPatient(ctx.app), 2);
    await flush();
    expect(events).toHaveLength(2);
  });

  it('annulation par le patient : marquée « patient » pour que le cabinet soit alerté', async () => {
    const doctor = await staffSession(ctx, 'doctor', doctorId);
    const events = collect(await connect({ session: doctor }));
    const patient = await registerPatient(ctx.app);
    const id = await patientBooks(patient, 0);
    await ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${id}/cancel`, headers: as(patient), payload: {} });
    await flush();
    expect(events.map((e) => [e.type, e.data.source, e.data.actor])).toEqual([
      ['appointment.booked', 'mobile', 'patient'],
      ['appointment.cancelled', 'mobile', 'patient'],
    ]);
  });

  it('le médecin est abonné d’office à SON agenda uniquement', async () => {
    const doctor = await staffSession(ctx, 'doctor', doctorId);
    const otherDoctorId = await seedDoctor(ctx.c.pool);
    const colleague = await staffSession(ctx, 'doctor', otherDoctorId);
    const mine = collect(await connect({ session: doctor }));
    const theirs = collect(await connect({ session: colleague }));

    await patientBooks(await registerPatient(ctx.app), 0);
    await flush();
    expect(mine).toHaveLength(1);
    expect(theirs).toHaveLength(0);
  });
});

describe('documents ajoutés au dossier', () => {
  const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(512, 0x41), Buffer.from('\n%%EOF\n')]);
  const upload = (s: Session, patientId: string) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/documents?${new URLSearchParams({ category: 'lab_result', title: 'Bilan', fileName: 'bilan.pdf' })}`,
      headers: { ...as(s), 'content-type': 'application/pdf' },
      payload: PDF,
    });

  it('document du patient : les soignants le reçoivent en direct, jamais le secrétariat ; rien de lisible sur le contenu', async () => {
    const patient = await registerPatient(ctx.app);
    const doctor = collect(await connect({ session: await staffSession(ctx, 'doctor', doctorId) }));
    const desk = await connect({ session: await staffSession(ctx, 'secretary') });
    expect(await emitWithAck(desk, 'subscribe', { doctorId })).toEqual({ ok: true });
    const secretary = collect(desk);

    expect((await upload(patient, patient.user.patientId!)).statusCode).toBe(201);
    await flush();
    expect(doctor).toEqual([expect.objectContaining({ type: 'document.added', data: expect.objectContaining({ category: 'lab_result', uploadedByRole: 'patient' }) })]);
    expect(JSON.stringify(doctor)).not.toContain('Bilan');
    expect(secretary).toEqual([]);
  });

  it('document du médecin : le patient le reçoit, pas un autre patient', async () => {
    const patient = await registerPatient(ctx.app);
    const mine = collect(await connect({ session: patient }));
    const other = collect(await connect({ session: await registerPatient(ctx.app) }));
    expect((await upload(await staffSession(ctx, 'doctor', doctorId), patient.user.patientId!)).statusCode).toBe(201);
    await flush();
    expect(mine).toEqual([expect.objectContaining({ type: 'document.added', data: expect.objectContaining({ uploadedByRole: 'doctor' }) })]);
    expect(other).toEqual([]);
  });
});

describe('famille et disponibilités en direct', () => {
  it('le papa reçoit les événements des RDV de son enfant', async () => {
    const papa = await registerPatient(ctx.app);
    const child = (
      await ctx.app.inject({ method: 'POST', url: '/api/v1/me/family', headers: as(papa), payload: { firstName: 'Yasmine', lastName: 'Amrani', birthDate: '2016-05-10', relationship: 'child' } })
    ).json().patient.id;
    const events = collect(await connect({ session: papa }));

    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/appointments',
      headers: as(papa),
      payload: { slotId: slots[0], appointmentTypeId: typeId, idempotencyKey: randomUUID(), patientId: child },
    });
    expect(res.statusCode).toBe(201);
    await flush();
    expect(events.map((e) => [e.type, e.data.patientId])).toEqual([['appointment.booked', child]]);
  });

  it('un patient qui regarde l’agenda voit un créneau se prendre puis se libérer (sans donnée personnelle)', async () => {
    const watcher = await registerPatient(ctx.app);
    const socket = await connect({ session: watcher });
    const availability: unknown[] = [];
    socket.on('slot.availability', (e: unknown) => availability.push(e));
    expect(await emitWithAck(socket, 'watch_availability', { doctorId })).toEqual({ ok: true });

    const booker = await registerPatient(ctx.app);
    const id = await patientBooks(booker, 1);
    await flush();
    await ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${id}/cancel`, headers: as(booker) });
    await flush();

    expect(availability).toEqual([
      { doctorId, slotId: slots[1], startsAt: expect.any(String), available: false },
      { doctorId, slotId: slots[1], startsAt: expect.any(String), available: true },
    ]);
    expect(JSON.stringify(availability)).not.toContain(booker.user.patientId!);
  });

  it('liste d’attente : l’inscrit reçoit la place en direct ; pour les autres, elle redevient indisponible', async () => {
    const booker = await registerPatient(ctx.app);
    const waiter = await registerPatient(ctx.app);
    const id = await patientBooks(booker, 2);
    const startsAt = (await ctx.c.pool.query<{ d: string }>(`SELECT to_char(starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS d FROM slots WHERE id = $1`, [slots[2]])).rows[0]!.d;
    // Aucun autre créneau libre ce jour-là (sinon il serait proposé dès l'inscription).
    await ctx.c.pool.query(`UPDATE slots SET status = 'blocked' WHERE doctor_id = $1 AND id <> $2`, [doctorId, slots[2]]);
    await ctx.app.inject({ method: 'POST', url: '/api/v1/waitlist', headers: as(waiter), payload: { doctorId, fromDate: startsAt, toDate: startsAt } });
    await flush();

    const offers: { data: { slotId: string; patientId: string } }[] = [];
    const waiterSocket = await connect({ session: waiter });
    waiterSocket.on('waitlist.offered', (e: { data: { slotId: string; patientId: string } }) => offers.push(e));
    const watcher = await connect({ session: await registerPatient(ctx.app) });
    const availability: { available: boolean }[] = [];
    watcher.on('slot.availability', (e: { available: boolean }) => availability.push(e));
    expect(await emitWithAck(watcher, 'watch_availability', { doctorId })).toEqual({ ok: true });

    await ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${id}/cancel`, headers: as(booker) });
    await flush();
    expect(offers).toEqual([expect.objectContaining({ data: expect.objectContaining({ slotId: slots[2], patientId: waiter.user.patientId }) })]);
    // Libérée par l'annulation, aussitôt reprise par la proposition.
    expect(availability.map((a) => a.available)).toEqual([true, false]);
  });

  it('watch_availability : validation et limite par connexion', async () => {
    const socket = await connect({ session: await registerPatient(ctx.app) });
    expect(await emitWithAck(socket, 'watch_availability', { doctorId: 'x' })).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
    for (let i = 0; i < 20; i++) expect((await emitWithAck(socket, 'watch_availability', { doctorId: randomUUID() })).ok).toBe(true);
    expect(await emitWithAck(socket, 'watch_availability', { doctorId: randomUUID() })).toMatchObject({ ok: false, code: 'TOO_MANY_SUBSCRIPTIONS' });
  });
});

describe('abonnements : validation et autorisations', () => {
  it('payload invalide → VALIDATION_ERROR ; patient → FORBIDDEN ; médecin sur un confrère → FORBIDDEN', async () => {
    const secretary = await connect({ session: await staffSession(ctx, 'secretary') });
    expect(await emitWithAck(secretary, 'subscribe', { doctorId: 'nope' })).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
    expect(await emitWithAck(secretary, 'subscribe', 'garbage')).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });

    const patient = await connect({ session: await registerPatient(ctx.app) });
    expect(await emitWithAck(patient, 'subscribe', { doctorId })).toMatchObject({ ok: false, code: 'FORBIDDEN' });

    const doctor = await connect({ session: await staffSession(ctx, 'doctor', doctorId) });
    expect(await emitWithAck(doctor, 'subscribe', { doctorId: randomUUID() })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(await emitWithAck(doctor, 'subscribe', { doctorId })).toEqual({ ok: true });
  });

  it('limite le nombre d’agendas suivis par connexion', async () => {
    const desk = await connect({ session: await staffSession(ctx, 'secretary') });
    for (let i = 0; i < 50; i++) expect((await emitWithAck(desk, 'subscribe', { doctorId: randomUUID() })).ok).toBe(true);
    expect(await emitWithAck(desk, 'subscribe', { doctorId: randomUUID() })).toMatchObject({ ok: false, code: 'TOO_MANY_SUBSCRIPTIONS' });
  });
});

describe('relais de l’outbox', () => {
  const fakeRelay = (published: string[], fail?: (e: OutboxRecord) => boolean) =>
    new OutboxRelay({
      tx: ctx.c.tx,
      outbox: ctx.c.repositories.outbox,
      publisher: {
        publish: (e) => {
          if (fail?.(e)) return false;
          published.push(e.id);
          return true;
        },
      },
      logger: ctx.c.logger,
      config: { intervalMs: 50, batchSize: 5, retentionDays: 7, purgeEveryMs: 3_600_000 },
    });

  async function seedEvents(n: number): Promise<void> {
    await ctx.c.pool.query(
      `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
       SELECT 'appointment', gen_random_uuid(), 'appointment.booked', '{}'::jsonb FROM generate_series(1, $1)`,
      [n],
    );
  }

  it('deux instances en parallèle : chaque événement est relayé exactement une fois', async () => {
    await seedEvents(40);
    const published: string[] = [];
    const a = fakeRelay(published);
    const b = fakeRelay(published);
    for (let i = 0; i < 6; i++) await Promise.all([a.tick(), b.tick()]);

    expect(published).toHaveLength(40);
    expect(new Set(published).size).toBe(40);
    expect(await ctx.c.repositories.outbox.pendingCount()).toBe(0);
  });

  it('un événement invalide est écarté sans bloquer les suivants', async () => {
    await seedEvents(3);
    const published: string[] = [];
    let first = true;
    await fakeRelay(published, () => {
      const drop = first;
      first = false;
      return drop;
    }).tick();
    expect(published).toHaveLength(2);
    expect(await ctx.c.repositories.outbox.pendingCount()).toBe(0);
  });

  it('le publisher réel rejette un contenu non conforme au contrat', async () => {
    await seedEvents(1); // payload '{}' : pas un AppointmentDto
    const secretary = await connect({ session: await staffSession(ctx, 'secretary') });
    const events = collect(secretary);
    await flush();
    expect(events).toEqual([]);
    expect(await ctx.c.repositories.outbox.pendingCount()).toBe(0);
  });

  it('purge les événements publiés au-delà de la rétention, jamais ceux en attente', async () => {
    await seedEvents(3);
    await ctx.c.pool.query(`UPDATE outbox_events SET published_at = now() - interval '10 days' WHERE id IN (SELECT id FROM outbox_events ORDER BY id LIMIT 2)`);
    expect(await ctx.c.repositories.outbox.purgePublished(7)).toBe(2);
    expect(await ctx.c.repositories.outbox.pendingCount()).toBe(1);
  });

  it('en fonctionnement continu (start/stop), les événements arrivent sans intervention', async () => {
    const patient = await registerPatient(ctx.app);
    const events = collect(await connect({ session: patient }));
    const realtime = createOutboxRelay(ctx.c, ctx.app);
    realtime.start();
    try {
      await patientBooks(patient, 0);
      const deadline = Date.now() + 3000;
      while (events.length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
      expect(events.map((e) => e.type)).toEqual(['appointment.booked']);
    } finally {
      await realtime.stop();
    }
  });
});

describe('proche ajouté depuis l’application', () => {
  it('tout le cabinet (accueil compris) est prévenu en direct ; les patients jamais', async () => {
    const desk = collect(await connect({ session: await staffSession(ctx, 'secretary') }));
    const doctor = collect(await connect({ session: await staffSession(ctx, 'doctor', doctorId) }));
    const papa = await registerPatient(ctx.app);
    const mine = collect(await connect({ session: papa }));
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/me/family',
      headers: as(papa),
      payload: { firstName: 'Yasmine', lastName: 'Amrani', birthDate: '2016-05-10', relationship: 'child' },
    });
    await flush();
    const expected = [
      expect.objectContaining({
        type: 'family.member_added',
        data: { patientId: res.json().patient.id, guardianPatientId: papa.user.patientId, linked: false },
      }),
    ];
    expect(desk).toEqual(expected);
    expect(doctor).toEqual(expected);
    expect(mine).toEqual([]);
  });
});

describe('appel interne médecin ↔ secrétariat', () => {
  const send = (s: Session, payload: object) => ctx.app.inject({ method: 'POST', url: '/api/v1/team/intercom', headers: as(s), payload });

  it('le médecin appelle le secrétariat : chaque secrétaire connectée le reçoit (avec le nom du médecin) ; la réponse revient au médecin seul', async () => {
    const doctor = await staffSession(ctx, 'doctor', doctorId);
    const nadia = await staffSession(ctx, 'secretary');
    const other = await staffSession(ctx, 'secretary');
    await ctx.c.pool.query(`UPDATE users SET first_name = 'Nadia', last_name = 'Alami' WHERE id = $1`, [nadia.user.id]);
    const atDoctor = collect(await connect({ session: doctor }));
    const atNadia = collect(await connect({ session: nadia }));
    const atOther = collect(await connect({ session: other }));
    const patient = collect(await connect({ session: await registerPatient(ctx.app) }));

    const online = (await ctx.app.inject({ method: 'GET', url: '/api/v1/team/online', headers: as(doctor) })).json().people;
    expect(online.map((p: { name: string }) => p.name).sort()).toEqual(['Nadia Alami', other.user.email].sort());

    const call = await send(doctor, { message: 'come_please' });
    expect(call.json()).toEqual({ id: expect.any(String), delivered: 2 });
    await new Promise((r) => setTimeout(r, 150));
    const expected = expect.objectContaining({ message: 'come_please', from: expect.objectContaining({ role: 'doctor', name: 'Dr Karim Alaoui' }), replyTo: null });
    expect(atNadia).toEqual([expected]);
    expect(atOther).toEqual([expected]);
    expect(atDoctor).toEqual([]);
    expect(patient).toEqual([]);

    const reply = await send(nadia, { message: 'coming', to: doctor.user.id, replyTo: call.json().id });
    expect(reply.json().delivered).toBe(1);
    await new Promise((r) => setTimeout(r, 150));
    expect(atDoctor).toEqual([expect.objectContaining({ message: 'coming', from: expect.objectContaining({ name: 'Nadia Alami' }), replyTo: call.json().id })]);
    expect(atOther).toHaveLength(1);
  });

  it('personne en ligne → delivered 0 ; jamais vers un patient ; message hors liste → 400 ; un patient ne peut pas appeler', async () => {
    const doctor = await staffSession(ctx, 'doctor', doctorId);
    expect((await send(doctor, { message: 'next_patient' })).json().delivered).toBe(0);
    const patient = await registerPatient(ctx.app);
    expect((await send(doctor, { message: 'come_please', to: patient.user.id })).statusCode).toBe(404);
    expect((await send(doctor, { message: 'texte libre' })).statusCode).toBe(400);
    expect((await send(patient, { message: 'come_please' })).statusCode).toBe(403);
  });
});
