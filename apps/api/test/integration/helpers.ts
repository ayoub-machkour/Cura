import { randomUUID } from 'node:crypto';
import pino from 'pino';
import type { Pool } from 'pg';
import type { LightMyRequestResponse } from 'fastify';
import type { UserDto } from '@cura/shared';
import { type App, buildApp } from '../../src/app';
import { ScryptPasswordHasher } from '../../src/common/security/password-hasher';
import { loadEnv } from '../../src/config/env';
import { type Container, type ContainerOverrides, createContainer } from '../../src/container';
import type { EmailMessage, EmailSender } from '../../src/infra/email';
import { MapsLinkResolver } from '../../src/infra/maps-link';
import type { PushMessage, PushReceipt, PushSender, PushTicket } from '../../src/infra/push';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertTestEnvironment } from './guard';

/** Paramètres scrypt allégés : les tests restent rapides, le format reste identique. */
export const FAST_HASHER = new ScryptPasswordHasher({ N: 2 ** 10, r: 8, p: 1 });
/** Les tests ne sortent jamais sur internet : un test qui en a besoin fournit sa propre réponse. */
const NO_NETWORK_MAPS = new MapsLinkResolver(async () => {
  throw new Error('réseau interdit en test');
});
export const PASSWORD = 'Test-Password-2026!';

/** Remplace le SMTP en test : capture les emails (contenu vérifiable) et peut simuler des pannes. */
export class CapturingEmailSender implements EmailSender {
  readonly sent: EmailMessage[] = [];
  /** Nombre de prochains envois qui échoueront (panne SMTP simulée). */
  failNext = 0;
  /** Destinataires dont l'envoi échoue toujours (adresse refusée). */
  readonly rejected = new Set<string>();

  async send(message: EmailMessage): Promise<void> {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error('SMTP indisponible (simulation)');
    }
    if (this.rejected.has(message.to)) throw new Error(`Adresse refusée (simulation)`);
    this.sent.push(message);
  }

  async close(): Promise<void> {}
}

/** Remplace Expo en test : capture les notifications et simule appareils désinscrits / pannes. */
export class CapturingPushSender implements PushSender {
  readonly sent: PushMessage[] = [];
  /** Jetons signalés « DeviceNotRegistered » dès l'envoi. */
  readonly unregistered = new Set<string>();
  /** Accusés de réception renvoyés par getReceipts (par ticket). */
  readonly receipts = new Map<string, PushReceipt>();
  failNext = 0;
  private counter = 0;

  async send(messages: PushMessage[]): Promise<PushTicket[]> {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error('Expo indisponible (simulation)');
    }
    return messages.map((m) => {
      if (this.unregistered.has(m.to)) return { ok: false, error: 'not registered', deviceNotRegistered: true };
      this.sent.push(m);
      return { ok: true, ticketId: `ticket-${++this.counter}` };
    });
  }

  async getReceipts(ticketIds: string[]): Promise<Map<string, PushReceipt>> {
    return new Map(ticketIds.filter((id) => this.receipts.has(id)).map((id) => [id, this.receipts.get(id)!]));
  }
}

/** Boîte email de chaque application de test (pour lire le code de connexion du personnel). */
const MAILBOXES = new WeakMap<App, CapturingEmailSender>();

/**
 * Code de connexion envoyé à `to` : lu puis RETIRÉ des emails capturés (les tests qui comptent
 * les emails ne voient que les leurs).
 */
export function takeLoginCode(mailbox: CapturingEmailSender, to: string): string {
  let index = -1;
  mailbox.sent.forEach((m, i) => {
    if (m.to === to && /^\d{6} est votre code de connexion/.test(m.subject)) index = i;
  });
  if (index < 0) throw new Error(`aucun code de connexion envoyé à ${to}`);
  const [message] = mailbox.sent.splice(index, 1);
  return message!.subject.slice(0, 6);
}

export interface TestContext {
  app: App;
  c: Container;
  email: CapturingEmailSender;
  push: CapturingPushSender;
  /** Dossier (temporaire) des fichiers déposés. */
  documentsDir: string;
  close(): Promise<void>;
}

export async function createTestContext(
  envOverrides: Record<string, string> = {},
  overrides: ContainerOverrides = {},
): Promise<TestContext> {
  // Documents : un dossier temporaire par contexte de test, supprimé à la fermeture.
  const documentsDir = mkdtempSync(join(tmpdir(), 'cura-documents-'));
  const raw = { DOCUMENTS_DIR: documentsDir, ...process.env, ...envOverrides };
  assertTestEnvironment(raw);
  const env = loadEnv(raw);
  const email = new CapturingEmailSender();
  const push = new CapturingPushSender();
  const c = createContainer(env, pino({ level: 'silent' }), { hasher: FAST_HASHER, email, push, mapsLinks: NO_NETWORK_MAPS, ...overrides });
  const app = await buildApp(c);
  await app.ready();
  MAILBOXES.set(app, email);
  return {
    app,
    c,
    email,
    push,
    documentsDir,
    async close() {
      await app.close();
      await c.close();
      rmSync(documentsDir, { recursive: true, force: true });
    },
  };
}

export async function resetState(ctx: TestContext): Promise<void> {
  await ctx.c.pool.query(
    `TRUNCATE refresh_tokens, users, outbox_events, payments, invoice_items, invoices, invoice_counters,
              appointments, slots, appointment_types, patients, doctors RESTART IDENTITY CASCADE`,
  );
  // Cabinet pas encore installé (chaque test installe ou crée ses comptes).
  await ctx.c.pool.query(`UPDATE practice SET name = NULL, installed_at = NULL, setup_code_hash = NULL`);
  await ctx.c.redis.flushdb(); // conteneur redis-test dédié
  // Fichiers déposés : le dossier temporaire repart vide, comme la base.
  rmSync(ctx.documentsDir, { recursive: true, force: true });
  mkdirSync(ctx.documentsDir, { recursive: true });
}

// --- Sessions -------------------------------------------------------------------

export interface Session {
  user: UserDto;
  csrf: string;
  cookies: Record<string, string>;
}

export function cookiesOf(res: LightMyRequestResponse): Record<string, string> {
  return Object.fromEntries(res.cookies.map((c) => [c.name, c.value]));
}

/** En-têtes d'une requête authentifiée par cookie (+ CSRF). */
export function as(session: Session): Record<string, string> {
  return {
    cookie: Object.entries(session.cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join('; '),
    'x-csrf-token': session.csrf,
  };
}

/** Connexion complète ; personnel : le code reçu par email est saisi automatiquement. */
export async function login(app: App, email: string, password = PASSWORD): Promise<Session> {
  const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password } });
  if (res.statusCode !== 200) throw new Error(`login ${email} → ${res.statusCode} ${res.body}`);
  const first = res.json<{ user: UserDto; csrfToken: string } | { codeRequired: true; challengeId: string }>();
  if (!('codeRequired' in first)) return { user: first.user, csrf: first.csrfToken, cookies: cookiesOf(res) };
  const mailbox = MAILBOXES.get(app);
  if (!mailbox) throw new Error('boîte email de test introuvable');
  const code = takeLoginCode(mailbox, email.trim().toLowerCase());
  const verified = await app.inject({ method: 'POST', url: '/api/v1/auth/login/verify', payload: { challengeId: first.challengeId, code } });
  if (verified.statusCode !== 200) throw new Error(`login code ${email} → ${verified.statusCode} ${verified.body}`);
  const body = verified.json<{ user: UserDto; csrfToken: string }>();
  return { user: body.user, csrf: body.csrfToken, cookies: cookiesOf(verified) };
}

/** Crée un compte du personnel directement en base, puis ouvre une session. */
export async function staffSession(
  ctx: TestContext,
  role: 'secretary' | 'doctor',
  doctorId?: string,
): Promise<Session> {
  const email = `${role}-${randomUUID().slice(0, 8)}@cura.test`;
  await ctx.c.repositories.auth.createUser({
    email,
    passwordHash: await FAST_HASHER.hash(PASSWORD),
    role,
    doctorId: doctorId ?? null,
  });
  return login(ctx.app, email);
}

export async function registerPatient(app: App, overrides: Partial<Record<string, string>> = {}): Promise<Session> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: {
      email: `patient-${randomUUID().slice(0, 8)}@cura.test`,
      password: PASSWORD,
      firstName: 'Amina',
      lastName: 'Benali',
      birthDate: '1992-03-14',
      sex: 'F',
      phone: '+212600000001',
      ...overrides,
    },
  });
  if (res.statusCode !== 201) throw new Error(`register → ${res.statusCode} ${res.body}`);
  const body = res.json<{ user: UserDto; csrfToken: string }>();
  return { user: body.user, csrf: body.csrfToken, cookies: cookiesOf(res) };
}

// --- Données de référence (SQL direct : rapide et indépendant de l'API) --------

export async function seedDoctor(pool: Pool, timezone = 'Africa/Casablanca'): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO doctors (first_name, last_name, specialty, registration_number, timezone)
     VALUES ('Karim', 'Alaoui', 'Médecine générale', $1, $2) RETURNING id`,
    [`REG-${randomUUID().slice(0, 8)}`, timezone],
  );
  return rows[0]!.id;
}

/**
 * Médecin titulaire du cabinet (celui créé par l'installation : il administre le cabinet) et sa
 * session. Le premier médecin titulaire de la base ; un autre médecin créé ensuite ne l'est pas.
 */
export async function titularSession(ctx: TestContext, timezone = 'Africa/Casablanca'): Promise<{ session: Session; doctorId: string }> {
  const { rows } = await ctx.c.pool.query<{ id: string }>(
    `INSERT INTO doctors (first_name, last_name, specialty, registration_number, timezone, is_titular)
     VALUES ('Karim', 'Benali', 'Médecine générale', $1, $2, NOT EXISTS (SELECT 1 FROM doctors WHERE is_titular)) RETURNING id`,
    [`TIT-${randomUUID().slice(0, 8)}`, timezone],
  );
  const doctorId = rows[0]!.id;
  return { session: await staffSession(ctx, 'doctor', doctorId), doctorId };
}

export async function seedAppointmentType(pool: Pool, durationMinutes = 20): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO appointment_types (code, label, duration_minutes, color_hex)
     VALUES ($1, 'Consultation', $2, '#2563EB') RETURNING id`,
    [`C_${randomUUID().slice(0, 8).toUpperCase()}`, durationMinutes],
  );
  return rows[0]!.id;
}

/** Crée des créneaux de 20 min à partir de `start`. */
export async function seedSlots(pool: Pool, doctorId: string, start: Date, count: number, minutes = 20): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const s = new Date(start.getTime() + i * minutes * 60_000);
    const e = new Date(s.getTime() + minutes * 60_000);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO slots (doctor_id, starts_at, ends_at) VALUES ($1, $2, $3) RETURNING id`,
      [doctorId, s, e],
    );
    ids.push(rows[0]!.id);
  }
  return ids;
}

export async function seedPatients(pool: Pool, count: number): Promise<string[]> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO patients (first_name, last_name, birth_date, phone)
     SELECT 'Patient', 'Nom' || chr(65 + g % 26) || chr(65 + (g / 26) % 26) || chr(65 + (g / 676) % 26),
            DATE '1990-01-01', '+2126000' || lpad(g::text, 5, '0')
       FROM generate_series(1, $1) g
     RETURNING id`,
    [count],
  );
  return rows.map((r) => r.id);
}

/** Demain 10:00 UTC (au-delà du délai de prévenance de 60 min). */
export const tomorrowAt10 = () => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 1);
  d.setUTCHours(10, 0, 0, 0);
  return d;
};
