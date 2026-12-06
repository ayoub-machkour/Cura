/**
 * Parcours complet sous charge, exécution : pnpm --filter @cura/api load:journey
 *
 * Vrai serveur HTTP (port éphémère), vraie base de TEST (garde-fou _test), Redis de test. Jamais la
 * base de développement, jamais internet (notifications et emails capturés en mémoire).
 *
 * Des milliers de patients ALÉATOIRES (noms, dates de naissance, téléphones) chez trois médecins :
 *   A. Parcours patients en parallèle : chercher un créneau, réserver, parfois annuler, s'inscrire
 *      sur la liste d'attente et prendre la place proposée, relire ses rendez-vous.
 *      Pendant ce temps : balayages de la liste d'attente et des retards, un congé posé en pleine
 *      charge (les rendez-vous de ce jour annulés ensuite), des créneaux sur un jour férié.
 *   B. Journée au cabinet : accueil de 30 patients avec rendez-vous et 10 sans rendez-vous, retard
 *      annoncé, le médecin appelle et termine chaque consultation, la file est relue en continu.
 * À la fin, les règles sont vérifiées en base : aucune double réservation, aucun chevauchement,
 * aucun rendez-vous un jour fermé, limite de rendez-vous par patient, une seule proposition de
 * liste d'attente par créneau, un seul patient en consultation, et aucune erreur serveur.
 *
 * Réglages : LOAD_PATIENTS (5000), LOAD_JOURNEYS (8000), LOAD_CONCURRENCY (100).
 * La limite de requêtes par minute est relevée pour mesurer l'application, pas le limiteur.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { parse } from 'dotenv';
import pino from 'pino';
import { addDays, localDate } from '@cura/shared';
import { buildApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { createContainer } from '../src/container';
import { holidaysBetween } from '../src/modules/closures/holidays';
import { assertTestEnvironment } from '../test/integration/guard';
import { CapturingEmailSender, CapturingPushSender, FAST_HASHER } from '../test/integration/helpers';

// --- environnement de test -------------------------------------------------------
const root = resolve(__dirname, '../../..');
const envFile = [resolve(root, '.env.test'), resolve(root, '.env.test.example')].find(existsSync)!;
const rawEnv = { ...parse(readFileSync(envFile)), ...process.env, RATE_LIMIT_MAX: '100000000' } as Record<string, string>;
assertTestEnvironment(rawEnv);
const env = loadEnv(rawEnv);

const PATIENTS = Number(process.env.LOAD_PATIENTS ?? 5000);
const JOURNEYS = Number(process.env.LOAD_JOURNEYS ?? 8000);
const CONCURRENCY = Number(process.env.LOAD_CONCURRENCY ?? 100);
const TZ = 'Africa/Casablanca';

// --- données aléatoires (fictives) ---------------------------------------------------
const FIRST = ['Amina', 'Omar', 'Youssef', 'Fatima', 'Mehdi', 'Salma', 'Hamza', 'Khadija', 'Ayoub', 'Imane', 'Rachid', 'Nadia', 'Yassine', 'Sara', 'Anas', 'Houda', 'Karim', 'Leila', 'Driss', 'Zineb', 'Ilyas', 'Meryem', 'Othmane', 'Hajar', 'Soufiane', 'Chaimae'];
const LAST = ['Alaoui', 'Bennani', 'Berrada', 'Tazi', 'El Fassi', 'Amrani', 'Idrissi', 'Chraibi', 'Benjelloun', 'Lahlou', 'Sqalli', 'Kettani', 'Ouazzani', 'Bouzidi', 'Naciri', 'Filali', 'Hajji', 'Mansouri', 'Ziani', 'Rami'];
const pick = <T>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)]!;
const chance = (p: number) => Math.random() < p;

// --- mesures -----------------------------------------------------------------------
interface Sample {
  label: string;
  ms: number;
  status: number;
}
const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;

async function runPool(count: number, concurrency: number, task: (i: number) => Promise<void>): Promise<number> {
  let next = 0;
  const start = performance.now();
  await Promise.all(
    Array.from({ length: Math.min(concurrency, count) }, async () => {
      while (next < count) await task(next++);
    }),
  );
  return performance.now() - start;
}

async function main(): Promise<void> {
  const push = new CapturingPushSender();
  const c = createContainer(env, pino({ level: process.env.LOAD_LOG ?? 'silent' }), { hasher: FAST_HASHER, push, email: new CapturingEmailSender() });
  const app = await buildApp(c);
  await app.listen({ host: '127.0.0.1', port: 0 });
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/api/v1`;
  const pool = c.pool;
  const samples: Sample[] = [];

  let maxWaiting = 0;
  const sampler = setInterval(() => (maxWaiting = Math.max(maxWaiting, pool.waitingCount)), 10);

  const call = async <T = unknown>(label: string, method: string, path: string, token: string, body?: unknown): Promise<{ status: number; json: T }> => {
    const t0 = performance.now();
    const res = await fetch(base + path, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    samples.push({ label, ms: performance.now() - t0, status: res.status });
    if (res.status >= 500 || (process.env.LOAD_DEBUG && res.status >= 400)) console.error(`${label} ${method} ${path} → ${res.status} ${text.slice(0, 300)}`);
    return { status: res.status, json: (text ? JSON.parse(text) : null) as T };
  };

  // --- préparation ---------------------------------------------------------------------
  const t0 = performance.now();
  await pool.query(
    `TRUNCATE appointment_status_changes, refresh_tokens, users, outbox_events, payments, invoice_items, invoices,
              invoice_counters, appointments, slots, appointment_types, patients, doctors RESTART IDENTITY CASCADE`,
  );
  await c.redis.flushdb();
  const { rows: doctors } = await pool.query<{ id: string }>(
    `INSERT INTO doctors (first_name, last_name, specialty, registration_number, timezone)
     SELECT f, l, 'Médecine générale', 'LOAD-' || g, $1
       FROM (VALUES (1, 'Karim', 'Alaoui'), (2, 'Nadia', 'Berrada'), (3, 'Hamza', 'Tazi')) AS v(g, f, l) RETURNING id`,
    [TZ],
  );
  const doctorIds = doctors.map((d) => d.id);
  const { rows: [type] } = await pool.query<{ id: string }>(
    `INSERT INTO appointment_types (code, label, duration_minutes, color_hex) VALUES ('LOAD', 'Consultation', 15, '#2563EB') RETURNING id`,
  );
  const typeId = type!.id;
  // Soin court de la journée au cabinet (créneaux de 5 minutes).
  const { rows: [quick] } = await pool.query<{ id: string }>(
    `INSERT INTO appointment_types (code, label, duration_minutes, color_hex) VALUES ('LOADQ', 'Contrôle rapide', 5, '#16A34A') RETURNING id`,
  );
  const quickTypeId = quick!.id;
  // 14 jours, 09:00 à 18:00 (heure du cabinet), toutes les 15 minutes, pour chaque médecin. Les jours
  // fériés reçoivent aussi des créneaux (comme des horaires ouverts avant le calendrier des fêtes).
  const today = localDate(new Date(), TZ);
  const { rowCount: slotCount } = await pool.query(
    `INSERT INTO slots (doctor_id, starts_at, ends_at)
     SELECT d, ((($2::date + day) + time '09:00') + make_interval(mins => 15 * k)) AT TIME ZONE $3,
               ((($2::date + day) + time '09:00') + make_interval(mins => 15 * (k + 1))) AT TIME ZONE $3
       FROM unnest($1::uuid[]) d, generate_series(1, 14) day, generate_series(0, 35) k`,
    [doctorIds, today, TZ],
  );
  const { rows: patients } = await pool.query<{ id: string }>(
    `INSERT INTO patients (first_name, last_name, birth_date, phone)
     SELECT f, l, b, '+2126' || lpad(g::text, 8, '0')
       FROM unnest($1::text[], $2::text[], $3::date[]) WITH ORDINALITY AS x(f, l, b, g) RETURNING id`,
    [
      Array.from({ length: PATIENTS }, () => pick(FIRST)),
      Array.from({ length: PATIENTS }, () => pick(LAST)),
      Array.from({ length: PATIENTS }, () => `${1940 + Math.floor(Math.random() * 80)}-${String(1 + Math.floor(Math.random() * 12)).padStart(2, '0')}-${String(1 + Math.floor(Math.random() * 28)).padStart(2, '0')}`),
    ],
  );
  const { rows: users } = await pool.query<{ id: string; patientId: string }>(
    `INSERT INTO users (email, password_hash, role, patient_id)
     SELECT 'load-' || p.id || '@cura.test', 'scrypt$1024$8$1$c2FsdA$aGFzaA', 'patient', p.id FROM unnest($1::uuid[]) AS p(id)
     RETURNING id, patient_id AS "patientId"`,
    [patients.map((p) => p.id)],
  );
  // Un tiers des patients ont l'application avec les notifications.
  await pool.query(
    `INSERT INTO push_tokens (user_id, token, platform)
     SELECT id, 'ExponentPushToken[load-' || replace(id::text, '-', '') || ']', 'android' FROM unnest($1::uuid[]) AS u(id)`,
    [users.filter(() => chance(1 / 3)).map((u) => u.id)],
  );
  const patientTokens = users.map((u) => ({ patientId: u.patientId, token: c.accessTokens.sign({ sub: u.id, role: 'patient', pid: u.patientId, did: null }) }));
  const staff = async (role: 'secretary' | 'doctor', doctorId: string | null) => {
    const u = await c.repositories.auth.createUser({ email: `${role}-${randomUUID().slice(0, 8)}@cura.test`, passwordHash: await FAST_HASHER.hash('x-load-only-1234'), role, doctorId });
    return c.accessTokens.sign({ sub: u.id, role, pid: null, did: doctorId });
  };
  const secretary = await staff('secretary', null);
  const doctorToken = await staff('doctor', doctorIds[0]!);
  const setupMs = performance.now() - t0;

  // --- A. Parcours patients ---------------------------------------------------------------
  const from = new Date().toISOString();
  const to = new Date(Date.now() + 15 * 86_400_000).toISOString();
  const closedDay = addDays(today, 3);
  let closureDone = false;
  let sweeping = true;
  const sweeps = (async () => {
    while (sweeping) {
      await c.services.waitlist.sweep().catch((e: unknown) => console.error('sweep liste d’attente', e));
      await c.services.delayNotices.sweep().catch((e: unknown) => console.error('sweep retards', e));
      await new Promise((r) => setTimeout(r, 200));
    }
  })();

  const journey = async (i: number) => {
    const p = patientTokens[i % patientTokens.length]!;
    const doctorId = pick(doctorIds);
    // Congé posé en pleine charge, chez le 2e médecin.
    if (!closureDone && i === Math.floor(JOURNEYS * 0.3)) {
      closureDone = true;
      await call('cabinet: poser un congé', 'POST', `/doctors/${doctorIds[1]}/closures`, secretary, { from: closedDay, to: closedDay, reason: 'leave' });
    }
    const slots = await call<{ data: { id: string }[] }>('patient: chercher un créneau', 'GET', `/doctors/${doctorId}/slots?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&limit=50`, p.token);
    const free = slots.json?.data ?? [];
    let booked: string | null = null;
    if (free.length > 0) {
      const res = await call<{ id: string }>('patient: réserver', 'POST', '/appointments', p.token, { slotId: pick(free).id, appointmentTypeId: typeId, idempotencyKey: randomUUID() });
      if (res.status === 201) booked = res.json.id;
    }
    if (booked && chance(0.3)) await call('patient: annuler', 'POST', `/appointments/${booked}/cancel`, p.token, {});
    if (chance(0.25)) {
      const joined = await call('patient: liste d’attente', 'POST', '/waitlist', p.token, {
        doctorId: doctorIds[2],
        fromDate: addDays(today, 1),
        toDate: addDays(today, 1 + Math.floor(Math.random() * 10)),
        dayPeriod: pick(['any', 'morning', 'afternoon']),
      });
      if (joined.status === 201) {
        const mine = await call<{ data: { id: string; offer: { slotId: string } | null }[] }>('patient: ma liste d’attente', 'GET', '/waitlist/mine', p.token);
        const offer = mine.json?.data?.find((e) => e.offer)?.offer;
        if (offer) await call('patient: prendre la place proposée', 'POST', '/appointments', p.token, { slotId: offer.slotId, appointmentTypeId: typeId, idempotencyKey: randomUUID() });
        else if (chance(0.3)) {
          const entry = mine.json?.data?.[0];
          if (entry) await call('patient: quitter la liste', 'DELETE', `/waitlist/${entry.id}`, p.token);
        }
      }
    }
    await call('patient: mes rendez-vous', 'GET', '/appointments/me', p.token);
  };
  maxWaiting = 0;
  const journeyMs = await runPool(JOURNEYS, CONCURRENCY, journey);
  const poolA = maxWaiting;
  // Les rendez-vous déjà pris ce jour-là sont annulés (chaque patient prévenu).
  const cancelled = await call<{ cancelled: number }>('cabinet: annuler les RDV du congé', 'POST', `/doctors/${doctorIds[1]}/closures/cancel-appointments`, secretary, { from: closedDay, to: closedDay });
  sweeping = false;
  await sweeps;

  // --- B. Journée au cabinet (aujourd'hui, 1er médecin) -----------------------------------
  const queueReport: Record<string, unknown> = {};
  const [h, m] = new Date().toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).split(':').map(Number);
  const minutesLeft = 24 * 60 - (h! * 60 + m!);
  // 30 créneaux de 5 minutes à partir de dans 30 minutes : il faut 3 heures avant minuit.
  if (minutesLeft < 3 * 60 + 10) {
    queueReport.skipped = 'trop tard dans la journée pour simuler une journée au cabinet';
  } else {
    const { rows: todaySlots } = await pool.query<{ id: string }>(
      `INSERT INTO slots (doctor_id, starts_at, ends_at)
       SELECT $1, date_trunc('minute', now()) + make_interval(mins => 30 + 5 * k), date_trunc('minute', now()) + make_interval(mins => 35 + 5 * k)
         FROM generate_series(0, 29) k RETURNING id`,
      [doctorIds[0]],
    );
    // Des patients sans aucun rendez-vous : la journée au cabinet ne dépend pas de la phase A.
    const { rows: free } = await pool.query<{ id: string }>(
      `INSERT INTO patients (first_name, last_name, birth_date, phone)
       SELECT ($1::text[])[1 + (g % 26)], 'Visite', DATE '1985-05-05', '+2125' || lpad(g::text, 8, '0') FROM generate_series(1, 40) g RETURNING id`,
      [FIRST],
    );
    const visitors = free.map((p) => p.id);
    const appts: string[] = [];
    await runPool(30, 30, async (k) => {
      const res = await call<{ id: string }>('accueil: réserver au guichet', 'POST', '/appointments', secretary, { patientId: visitors[k], slotId: todaySlots[k]!.id, appointmentTypeId: quickTypeId, idempotencyKey: randomUUID() });
      if (res.status === 201) appts.push(res.json.id);
    });
    // Arrivées, sans RDV et lectures de la file en même temps.
    let polling = true;
    const pollers = Promise.all(
      Array.from({ length: 20 }, async () => {
        while (polling) await call('cabinet: lire la file', 'GET', `/queue?doctorId=${doctorIds[0]}`, secretary);
      }),
    );
    await runPool(40, 40, async (k) => {
      if (k < 30) {
        if (appts[k]) await call('accueil: arrivée', 'POST', `/appointments/${appts[k]}/check-in`, secretary);
      } else {
        await call('accueil: patient sans RDV', 'POST', '/walk-ins', secretary, { patientId: visitors[k], doctorId: doctorIds[0], appointmentTypeId: quickTypeId, note: 'Arrivé sans rendez-vous' });
      }
    });
    await call('accueil: annoncer un retard', 'POST', `/doctors/${doctorIds[0]}/delay-announcements`, secretary, { minutes: 5 });
    // Le médecin appelle le premier de la file et termine, jusqu'à ce que la salle soit vide.
    let seen = 0;
    for (;;) {
      const q = await call<{ waiting: { appointmentId: string }[] }>('médecin: lire la file', 'GET', `/queue?doctorId=${doctorIds[0]}`, doctorToken);
      const next = q.json.waiting[0];
      if (!next) break;
      await call('médecin: appeler', 'POST', `/appointments/${next.appointmentId}/start`, doctorToken);
      await call('médecin: terminer', 'POST', `/appointments/${next.appointmentId}/complete`, doctorToken);
      if (++seen > 60) break;
    }
    polling = false;
    await pollers;
    queueReport.consultations = seen;
  }

  // --- vérifications -------------------------------------------------------------------
  const one = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows[0]!.n as number;
  const holidays = holidaysBetween(today, addDays(today, 15)).map((h) => h.date);
  const invariants = {
    'créneaux réservés deux fois': await one(
      `SELECT count(*)::int AS n FROM (SELECT slot_id FROM appointments WHERE slot_id IS NOT NULL AND status NOT IN ('cancelled', 'no_show') GROUP BY slot_id HAVING count(*) > 1) x`,
    ),
    'RDV qui se chevauchent chez un médecin': await one(
      `SELECT count(*)::int AS n FROM appointments a JOIN appointments b ON a.doctor_id = b.doctor_id AND a.id < b.id
        WHERE NOT a.is_walk_in AND NOT b.is_walk_in AND a.status NOT IN ('cancelled', 'no_show') AND b.status NOT IN ('cancelled', 'no_show')
          AND tstzrange(a.starts_at, a.ends_at) && tstzrange(b.starts_at, b.ends_at)`,
    ),
    'patients avec deux RDV en même temps': await one(
      `SELECT count(*)::int AS n FROM appointments a JOIN appointments b ON a.patient_id = b.patient_id AND a.id < b.id
        WHERE a.status NOT IN ('cancelled', 'no_show', 'completed') AND b.status NOT IN ('cancelled', 'no_show', 'completed')
          AND tstzrange(a.starts_at, a.ends_at) && tstzrange(b.starts_at, b.ends_at)`,
    ),
    'patients au-delà de la limite de RDV en ligne': await one(
      `SELECT count(*)::int AS n FROM (SELECT patient_id FROM appointments WHERE source = 'mobile' AND status IN ('scheduled', 'confirmed') AND starts_at > now()
        GROUP BY patient_id HAVING count(*) > $1) x`,
      [env.BOOKING_MAX_ACTIVE_PER_PATIENT],
    ),
    'RDV actifs un jour de congé': await one(
      `SELECT count(*)::int AS n FROM appointments WHERE doctor_id = $1 AND status IN ('scheduled', 'confirmed') AND (starts_at AT TIME ZONE $2)::date = $3::date`,
      [doctorIds[1], TZ, closedDay],
    ),
    'créneaux libres restés un jour de congé': await one(
      `SELECT count(*)::int AS n FROM slots s WHERE s.doctor_id = $1 AND (s.starts_at AT TIME ZONE $2)::date = $3::date
          AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = s.id AND a.status NOT IN ('cancelled', 'no_show'))`,
      [doctorIds[1], TZ, closedDay],
    ),
    'RDV pris un jour férié': await one(
      `SELECT count(*)::int AS n FROM appointments WHERE status NOT IN ('cancelled') AND (starts_at AT TIME ZONE $1)::date = ANY($2::date[])`,
      [TZ, holidays],
    ),
    'créneaux proposés à deux inscrits à la fois': await one(
      `SELECT count(*)::int AS n FROM (SELECT slot_id FROM waitlist_offers WHERE accepted_at IS NULL AND expires_at > now() GROUP BY slot_id HAVING count(*) > 1) x`,
    ),
    'inscrits avec deux propositions en cours': await one(
      `SELECT count(*)::int AS n FROM (SELECT entry_id FROM waitlist_offers WHERE accepted_at IS NULL AND expires_at > now() GROUP BY entry_id HAVING count(*) > 1) x`,
    ),
    'places proposées déjà prises par un autre': await one(
      `SELECT count(*)::int AS n FROM waitlist_offers o JOIN waitlist_entries e ON e.id = o.entry_id
         JOIN appointments a ON a.slot_id = o.slot_id AND a.status NOT IN ('cancelled', 'no_show')
        WHERE o.accepted_at IS NULL AND o.expires_at > now() AND a.patient_id <> e.patient_id`,
    ),
    'patients en consultation en même temps (par médecin)': await one(
      `SELECT coalesce(max(n), 0)::int AS n FROM (SELECT count(*) n FROM appointments WHERE status = 'in_consultation' GROUP BY doctor_id) x`,
    ),
    'erreurs serveur (5xx)': samples.filter((s) => s.status >= 500).length,
  };

  clearInterval(sampler);
  await app.close();
  await c.close();

  // --- rapport ---------------------------------------------------------------------------
  const counts = await Promise.resolve({
    patients: PATIENTS,
    médecins: doctorIds.length,
    créneaux: slotCount,
    parcours: JOURNEYS,
    'requêtes HTTP': samples.length,
    'concurrence': CONCURRENCY,
    'préparation (s)': Math.round(setupMs / 100) / 10,
    'parcours (s)': Math.round(journeyMs / 100) / 10,
    'requêtes/s (parcours)': Math.round((samples.length / journeyMs) * 1000),
    'attente max du pool PostgreSQL': poolA,
    'RDV annulés pour le congé': cancelled.json.cancelled,
    'notifications envoyées (capturées)': push.sent.length,
    ...queueReport,
  });
  console.log('\n=== Volume');
  console.table(counts);
  const byLabel = new Map<string, Sample[]>();
  for (const s of samples) byLabel.set(s.label, [...(byLabel.get(s.label) ?? []), s]);
  const rows: Record<string, unknown> = {};
  for (const [label, list] of byLabel) {
    const ms = list.map((s) => s.ms).sort((a, b) => a - b);
    const statuses: Record<number, number> = {};
    for (const s of list) statuses[s.status] = (statuses[s.status] ?? 0) + 1;
    rows[label] = { n: list.length, 'p50 ms': Math.round(pct(ms, 50)), 'p95 ms': Math.round(pct(ms, 95)), 'p99 ms': Math.round(pct(ms, 99)), statuts: JSON.stringify(statuses) };
  }
  console.log('\n=== Temps de réponse par action');
  console.table(rows);
  console.log('\n=== Règles vérifiées en base (0 attendu partout, 1 au plus pour la consultation)');
  console.table(invariants);
  const broken = Object.entries(invariants).filter(([k, v]) => (k.startsWith('patients en consultation') ? v > 1 : v > 0));
  if (broken.length > 0) {
    console.error('\nÉCHEC :', broken);
    process.exitCode = 1;
  } else {
    console.log('\nOK : toutes les règles tiennent sous la charge, aucune erreur serveur.');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
