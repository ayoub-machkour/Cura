/**
 * Données de démonstration pour essayer l'application cabinet « en vrai » (développement uniquement).
 *
 *   pnpm --filter @cura/api seed:demo        (stack docker compose démarrée)
 *
 * Passe par l'API HTTP comme un vrai utilisateur : toutes les règles métier s'appliquent
 * (validation, créneaux, délai de prévenance…). Ré-exécutable : ce qui existe déjà est réutilisé.
 *
 * Pas de compte administrateur : le médecin titulaire administre son cabinet. Cabinet pas encore
 * installé : donnez le code d'installation affiché dans les journaux de l'API
 * (SEED_SETUP_CODE=XXXX-XXXX-…), le script installe le cabinet de démonstration avec le médecin
 * dr.benali@demo.cura.ma. Sinon il se connecte avec le compte de ce médecin (ou SEED_EMAIL / SEED_PASSWORD).
 * Le code de connexion envoyé par email (double vérification) est lu dans Mailpit
 * (SEED_MAILPIT_URL, http://localhost:8025 par défaut).
 *
 * Crée : un compte secrétariat (mot de passe temporaire à changer), trois soins,
 * les créneaux des trois prochaines semaines, une douzaine de patients, des rendez-vous et
 * deux patients sans rendez-vous en salle d'attente.
 */
import { randomUUID } from 'node:crypto';

const BASE = (process.env.SEED_API_URL ?? 'http://localhost:8080/api/v1').replace(/\/$/, '');
/** Mot de passe des comptes de démonstration (développement local uniquement). */
const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'demo-cura-cabinet';
const DOCTOR_EMAIL = process.env.SEED_EMAIL ?? 'dr.benali@demo.cura.ma';
const DOCTOR_PASSWORD = process.env.SEED_PASSWORD ?? DEMO_PASSWORD;
const SETUP_CODE = process.env.SEED_SETUP_CODE;
const MAILPIT_URL = (process.env.SEED_MAILPIT_URL ?? 'http://localhost:8025').replace(/\/$/, '');

// --- Garde-fous : jamais contre une API distante ni en production ---------------
const host = new URL(BASE).hostname;
if (!['localhost', '127.0.0.1'].includes(host) || process.env.NODE_ENV === 'production') {
  console.error(`Refusé : les données de démonstration ne se créent que sur une API locale (reçu : ${host}).`);
  process.exit(1);
}

// --- Client HTTP minimal : cookies de session, CSRF, rythme et 429 --------------
const cookies = new Map<string, string>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(`${status} ${code} : ${message}`);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    await sleep(120); // ~8 requêtes/s : sous les limites de Nginx et de l'API
    const headers: Record<string, string> = { accept: 'application/json', cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; ') };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const csrf = cookies.get('cura_csrf');
    if (method !== 'GET' && csrf) headers['x-csrf-token'] = csrf;
    const res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const [k, ...v] = pair!.split('=');
      cookies.set(k!.trim(), v.join('='));
    }
    if (res.status === 429 && attempt < 5) {
      await sleep(Number(res.headers.get('retry-after') ?? 5) * 1000);
      continue;
    }
    const text = await res.text();
    const json = text ? JSON.parse(text) : undefined;
    if (!res.ok) throw new HttpError(res.status, json?.code ?? 'HTTP', json?.message ?? text);
    return json as T;
  }
}
const get = <T>(path: string) => call<T>('GET', path);
const post = <T>(path: string, body?: unknown) => call<T>('POST', path, body);

type Session = { user: { role: string; doctorId: string | null } };

/** Code de connexion envoyé à `email` depuis `since`, lu dans Mailpit (boîte email locale). */
async function loginCodeFor(email: string, since: number): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const res = await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
    const { messages } = (await res.json()) as { messages: { Subject: string; Created: string }[] };
    const found = messages.find((m) => /^\d{6} est votre code de connexion/.test(m.Subject) && new Date(m.Created).getTime() >= since - 5000);
    if (found) return found.Subject.slice(0, 6);
    await sleep(500);
  }
  throw new Error(`Aucun code de connexion reçu dans Mailpit (${MAILPIT_URL}) pour ${email}.`);
}

/** Connexion du personnel : mot de passe, puis le code reçu par email si l'API le demande. */
async function login(email: string, password: string): Promise<Session> {
  const since = Date.now();
  const res = await post<Session | { codeRequired: true; challengeId: string }>('/auth/login', { email, password });
  if (!('codeRequired' in res)) return res;
  const code = await loginCodeFor(email, since);
  return post<Session>('/auth/login/verify', { challengeId: res.challengeId, code, trustDevice: false });
}

/** Crée, ou ignore si l'API répond que cela existe déjà (409). */
async function createOrSkip<T>(label: string, create: () => Promise<T>): Promise<T | null> {
  try {
    const created = await create();
    console.log(`  + ${label}`);
    return created;
  } catch (err) {
    if (err instanceof HttpError && err.status === 409) {
      console.log(`  = ${label} (déjà présent)`);
      return null;
    }
    throw err;
  }
}

type Page<T> = { data: T[]; page: { nextCursor: string | null } };
type Doctor = { id: string; lastName: string; registrationNumber: string };
type Service = { id: string; code: string; doctorId: string | null; durationMinutes: number; isActive: boolean };
type Patient = { id: string; firstName: string; lastName: string; phone: string };
type Slot = { id: string; startsAt: string };
type Appointment = { id: string; version: number };

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

const PATIENTS = [
  ['Amina', 'El Amrani', '1988-03-14', 'F', '+212612000101'],
  ['Youssef', 'Haddad', '1975-11-02', 'M', '+212612000102'],
  ['Fatima Zahra', 'Bennani', '1992-07-21', 'F', '+212612000103'],
  ['Omar', 'Tazi', '1960-01-30', 'M', '+212612000104'],
  ['Khadija', 'Alami', '1955-09-12', 'F', '+212612000105'],
  ['Mehdi', 'Berrada', '2001-05-05', 'M', '+212612000106'],
  ['Salma', 'Chraibi', '1999-12-24', 'F', '+212612000107'],
  ['Hamza', 'Idrissi', '1983-04-18', 'M', '+212612000108'],
  ['Leila', 'Fassi', '1970-08-09', 'F', '+212612000109'],
  ['Driss', 'Ouazzani', '1948-02-27', 'M', '+212612000110'],
  ['Nadia', 'Kettani', '1995-06-15', 'F', '+212612000111'],
  ['Rayan', 'Sekkat', '2015-10-01', 'M', '+212612000112'],
] as const;

async function main() {
  console.log(`Données de démonstration → ${BASE}`);
  const { installed } = await get<{ installed: boolean }>('/setup/status');
  if (!installed) {
    if (!SETUP_CODE) throw new Error('Cabinet pas encore installé : relancez avec SEED_SETUP_CODE (code affiché dans les journaux de l’API).');
    await post('/setup', {
      setupCode: SETUP_CODE,
      practice: { name: 'Cabinet de démonstration', address: '12 rue de la Liberté', city: 'Casablanca', phone: '+212522000000' },
      doctor: {
        firstName: 'Karim',
        lastName: 'Benali',
        specialty: 'Médecine générale',
        registrationNumber: '14523',
        timezone: 'Africa/Casablanca',
        email: DOCTOR_EMAIL,
        password: DOCTOR_PASSWORD,
      },
    });
    console.log(`Cabinet installé : Dr Benali (${DOCTOR_EMAIL})`);
  }
  const session = await login(DOCTOR_EMAIL, DOCTOR_PASSWORD).catch((err: unknown) => {
    if (err instanceof HttpError && err.status === 401) {
      throw new Error(
        `Connexion refusée pour ${DOCTOR_EMAIL} : installez d’abord le cabinet (page /installation) avec ce médecin, ou donnez SEED_EMAIL et SEED_PASSWORD.`,
      );
    }
    throw err;
  });
  if (session.user.role !== 'doctor' || !session.user.doctorId) throw new Error('Ce compte n’est pas celui d’un médecin.');

  console.log('Médecin et secrétariat');
  const doctor = (await get<Page<Doctor>>('/doctors?limit=100')).data.find((d) => d.id === session.user.doctorId);
  if (!doctor) throw new Error('Médecin du compte introuvable.');
  console.log(`  = Dr ${doctor.lastName}`);
  // Le médecin donne un mot de passe temporaire ; la secrétaire choisit ensuite le sien (ici, le
  // mot de passe de démonstration) : on rejoue ce parcours dans une session à part.
  const temporary = `${DEMO_PASSWORD}-provisoire`;
  const secretary = await createOrSkip('compte secrétariat accueil@demo.cura.ma', () =>
    post('/team/secretaries', { firstName: 'Salma', lastName: 'Accueil', email: 'accueil@demo.cura.ma', password: temporary }),
  );
  if (secretary) {
    const doctorCookies = new Map(cookies);
    cookies.clear();
    await login('accueil@demo.cura.ma', temporary);
    await post('/me/password', { currentPassword: temporary, newPassword: DEMO_PASSWORD });
    cookies.clear();
    for (const [k, v] of doctorCookies) cookies.set(k, v);
  }

  console.log('Soins');
  const SERVICES = [
    { code: 'CONSULT', label: 'Consultation', durationMinutes: 30, colorHex: '#0F766E', defaultPriceCents: 25000, bookableOnline: true },
    { code: 'CONTROLE', label: 'Contrôle', durationMinutes: 15, colorHex: '#1D4ED8', defaultPriceCents: 15000, bookableOnline: true },
    { code: 'ECG', label: 'Électrocardiogramme', durationMinutes: 30, colorHex: '#B45309', defaultPriceCents: 30000, bookableOnline: false },
  ];
  for (const s of SERVICES) await createOrSkip(s.label, () => post('/appointment-types', { ...s, doctorId: doctor.id }));
  const services = (await get<Page<Service>>(`/appointment-types?doctorId=${doctor.id}&limit=100`)).data.filter(
    (s) => s.doctorId === doctor.id && s.isActive,
  );
  const byCode = new Map(services.map((s) => [s.code, s]));

  console.log('Créneaux (3 semaines, lundi → samedi)');
  const today = new Date();
  const { created } = await post<{ created: number }>(`/doctors/${doctor.id}/slots/generate`, {
    from: isoDay(today),
    to: isoDay(addDays(today, 21)),
    weekdays: [1, 2, 3, 4, 5, 6],
    ranges: [
      { start: '09:00', end: '12:30' },
      { start: '14:30', end: '18:00' },
    ],
    slotMinutes: 30,
    onlineBookable: true,
  });
  console.log(`  + ${created} créneau(x) 09:00–12:30 et 14:30–18:00`);

  console.log('Patients');
  const patients: Patient[] = [];
  for (const [firstName, lastName, birthDate, sex, phone] of PATIENTS) {
    const found = (await get<Page<Patient>>(`/patients?q=${encodeURIComponent(phone)}&limit=5`)).data.find((p) => p.phone === phone);
    if (found) {
      patients.push(found);
      continue;
    }
    patients.push(await post<Patient>('/patients', { firstName, lastName, birthDate, sex, phone }));
    console.log(`  + ${firstName} ${lastName}`);
  }

  console.log('Rendez-vous (aujourd’hui et les 5 prochains jours)');
  const period = `from=${encodeURIComponent(today.toISOString())}&to=${encodeURIComponent(addDays(today, 6).toISOString())}`;
  const slots = (await get<Page<Slot>>(`/doctors/${doctor.id}/slots?${period}&limit=100`)).data;
  const consult = byCode.get('CONSULT')!;
  const controle = byCode.get('CONTROLE')!;
  // Ré-exécution : on complète jusqu'à 24 rendez-vous actifs, sans en ajouter d'autres.
  const existing = (await get<Page<{ status: string; slotId: string | null }>>(`/appointments?doctorId=${doctor.id}&${period}&limit=100`)).data.filter(
    (a) => a.slotId !== null && ['scheduled', 'confirmed'].includes(a.status),
  ).length;
  const target = Math.max(0, 24 - existing);
  let booked = 0;
  // Un créneau sur deux environ, patients et soins en alternance (déterministe).
  for (let i = 0; i < slots.length && booked < target; i += 2) {
    const patient = patients[booked % patients.length]!;
    const service = booked % 3 === 0 ? controle : consult;
    const appointment = await post<Appointment>('/appointments', {
      slotId: slots[i]!.id,
      appointmentTypeId: service.id,
      patientId: patient.id,
      idempotencyKey: randomUUID(),
    }).catch((err: unknown) => {
      // Créneau déjà pris lors d'une exécution précédente, conflit horaire du patient… : on passe.
      if (err instanceof HttpError && [409, 422].includes(err.status)) return null;
      throw err;
    });
    if (!appointment) continue;
    booked++;
    if (booked % 2 === 0) await post(`/appointments/${appointment.id}/confirm`, { expectedVersion: appointment.version });
  }
  console.log(`  + ${booked} rendez-vous (${existing} déjà présents)`);

  console.log('Salle d’attente : deux patients sans rendez-vous');
  for (const patient of patients.slice(-2)) {
    await createOrSkip(`${patient.firstName} ${patient.lastName}`, () =>
      post('/walk-ins', { patientId: patient.id, doctorId: doctor.id, appointmentTypeId: consult.id }),
    );
  }

  // Dossiers à rapprocher : deux patients déjà suivis au cabinet s'inscrivent eux-mêmes dans
  // l'application (mêmes nom, prénom et date de naissance) ; le secrétariat voit les deux
  // dossiers côte à côte et les fusionne. Chaque inscription se fait dans une session à part.
  console.log('Inscriptions dans l’application (dossiers à rapprocher)');
  const APP_SIGNUPS = [
    { email: 'khadija.alami@demo.cura.ma', firstName: 'Khadija', lastName: 'Alami', birthDate: '1955-09-12', sex: 'F', phone: '+212661000205' },
    { email: 'omar.tazi@demo.cura.ma', firstName: 'Omar', lastName: 'Tazi', birthDate: '1960-01-30', sex: 'M', phone: '+212661000204' },
  ];
  const staffCookies = new Map(cookies);
  for (const signup of APP_SIGNUPS) {
    cookies.clear();
    await createOrSkip(`${signup.firstName} ${signup.lastName} (${signup.email})`, () =>
      post('/auth/register', { ...signup, password: DEMO_PASSWORD }),
    );
  }
  cookies.clear();
  for (const [k, v] of staffCookies) cookies.set(k, v);
  const pending = (await get<Page<unknown>>('/patient-link-requests?limit=50')).data.length;
  console.log(`  = ${pending} dossier(s) à rapprocher (menu « Dossiers à rapprocher »)`);

  console.log('\nTerminé. Application cabinet : http://localhost:8080');
  console.log(`  Médecin     : ${DOCTOR_EMAIL}`);
  console.log(`  Secrétariat : accueil@demo.cura.ma / ${DEMO_PASSWORD}`);
  console.log(`  Patients (application) : khadija.alami@demo.cura.ma, omar.tazi@demo.cura.ma / ${DEMO_PASSWORD}`);
}

main().catch((err: unknown) => {
  console.error('Échec :', err instanceof Error ? err.message : err);
  process.exit(1);
});
