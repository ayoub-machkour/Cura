/**
 * Patients FICTIFS en nombre, pour essayer l'application cabinet avec une vraie patientèle
 * (développement uniquement) :
 *
 *   pnpm --filter @cura/api seed:patients              (300 patients)
 *   SEED_PATIENTS=1000 pnpm --filter @cura/api seed:patients
 *
 * Passe par l'API HTTP avec le compte du médecin titulaire (il administre le cabinet, il n'y a
 * pas de compte administrateur) : toutes les règles s'appliquent. Par défaut, le médecin du cabinet de
 * démonstration (`pnpm seed:demo`) ; un autre avec SEED_EMAIL et SEED_PASSWORD. Noms, dates de
 * naissance, couvertures et téléphones tirés au hasard (tirage reproductible), téléphones dans une
 * plage réservée (+212 6 63 …) et emails en @example.com (domaine réservé, jamais livré).
 * Puis environ 40 % de rendez-vous sur les deux prochaines semaines, avec parfois une note pour le
 * médecin, et une dizaine d'inscrits sur la liste d'attente.
 * Ré-exécutable : les patients déjà créés (même téléphone) sont réutilisés.
 */
import { randomUUID } from 'node:crypto';
import { PATIENT_COVERAGES } from '@cura/shared';

const BASE = (process.env.SEED_API_URL ?? 'http://localhost:8080/api/v1').replace(/\/$/, '');
// Identifiants du cabinet de DÉMONSTRATION local (voir seed-demo.ts), jamais ceux d'un vrai cabinet.
const DOCTOR_EMAIL = process.env.SEED_EMAIL ?? 'dr.benali@demo.cura.ma';
const DOCTOR_PASSWORD = process.env.SEED_PASSWORD ?? process.env.DEMO_PASSWORD ?? 'demo-cura-cabinet';
const COUNT = Number(process.env.SEED_PATIENTS ?? 300);

const host = new URL(BASE).hostname;
if (!['localhost', '127.0.0.1'].includes(host) || process.env.NODE_ENV === 'production') {
  console.error(`Refusé : les patients fictifs ne se créent que sur une API locale (reçu : ${host}).`);
  process.exit(1);
}
if (!Number.isInteger(COUNT) || COUNT < 1 || COUNT > 5000) {
  console.error('SEED_PATIENTS : un nombre entre 1 et 5000.');
  process.exit(1);
}

// --- tirage reproductible ---------------------------------------------------------------
let state = 20261206;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T>(xs: readonly T[]) => xs[Math.floor(random() * xs.length)]!;
const chance = (p: number) => random() < p;

const WOMEN = ['Amina', 'Fatima Zahra', 'Khadija', 'Salma', 'Imane', 'Nadia', 'Sara', 'Houda', 'Leila', 'Zineb', 'Meryem', 'Hajar', 'Chaimae', 'Asmae', 'Ghita', 'Kawtar', 'Loubna', 'Malak', 'Nour', 'Rim', 'Siham', 'Wiam', 'Yasmine', 'Hind', 'Btissam'];
const MEN = ['Omar', 'Youssef', 'Mehdi', 'Hamza', 'Ayoub', 'Rachid', 'Yassine', 'Anas', 'Karim', 'Driss', 'Ilyas', 'Othmane', 'Soufiane', 'Adam', 'Amine', 'Badr', 'Hicham', 'Ismail', 'Jamal', 'Khalid', 'Mohammed', 'Nabil', 'Reda', 'Said', 'Zakaria'];
const LAST = ['Alaoui', 'Bennani', 'Berrada', 'Tazi', 'El Fassi', 'Amrani', 'Idrissi', 'Chraibi', 'Benjelloun', 'Lahlou', 'Sqalli', 'Kettani', 'Ouazzani', 'Bouzidi', 'Naciri', 'Filali', 'Hajji', 'Mansouri', 'Ziani', 'Rami', 'El Khatib', 'Sefrioui', 'Guessous', 'Benkirane', 'Tahiri', 'Squalli', 'Lamrani', 'Chami', 'Belhaj', 'Zerouali'];
const NOTES = ['Douleur au genou depuis hier', 'Renouvellement d’ordonnance', 'Fièvre depuis deux jours', 'Résultats d’analyses à montrer', 'Contrôle de tension', 'Toux persistante', 'Certificat médical pour le sport'];

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const ascii = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]+/g, '.');

/** Pyramide des âges simple : enfants, adultes, personnes âgées. */
function birthDate(): string {
  const age = chance(0.2) ? Math.floor(random() * 15) + 1 : chance(0.8) ? Math.floor(random() * 50) + 16 : Math.floor(random() * 25) + 66;
  const year = new Date().getFullYear() - age;
  return `${year}-${pad(1 + Math.floor(random() * 12))}-${pad(1 + Math.floor(random() * 28))}`;
}

// --- client HTTP : cookies de session, CSRF, rythme et 429 ------------------------------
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
    await sleep(110); // sous les limites de Nginx et de l'API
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
const skipRefusal = (err: unknown) => {
  if (err instanceof HttpError && [409, 422].includes(err.status)) return null;
  throw err;
};

type Page<T> = { data: T[]; page: { nextCursor: string | null } };
type Doctor = { id: string; lastName: string; isActive: boolean; timezone: string };
type Service = { id: string; doctorId: string | null; isActive: boolean; durationMinutes: number };
type Patient = { id: string; phone: string };
type Slot = { id: string; startsAt: string; endsAt: string };

async function main() {
  console.log(`Patients fictifs (${COUNT}) → ${BASE}`);
  const session = await post<{ user: { role: string; doctorId: string | null } }>('/auth/login', { email: DOCTOR_EMAIL, password: DOCTOR_PASSWORD }).catch((err: unknown) => {
    if (err instanceof HttpError && err.status === 401) {
      throw new Error(`Connexion refusée pour ${DOCTOR_EMAIL} : lancez d’abord « pnpm seed:demo », ou donnez SEED_EMAIL et SEED_PASSWORD du médecin.`);
    }
    throw err;
  });
  if (session.user.role !== 'doctor' || !session.user.doctorId) throw new Error('Ce compte n’est pas celui d’un médecin.');

  const doctor = (await get<Page<Doctor>>('/doctors?limit=100')).data.find((d) => d.id === session.user.doctorId);
  if (!doctor?.isActive) throw new Error('Le médecin de ce compte n’est pas actif.');
  console.log(`Cabinet : Dr ${doctor.lastName}`);

  console.log('Patients');
  const patients: Patient[] = [];
  let created = 0;
  for (let i = 0; i < COUNT; i++) {
    const woman = chance(0.52);
    const firstName = pick(woman ? WOMEN : MEN);
    const lastName = pick(LAST);
    const phone = `+2126630${pad(i, 5)}`;
    const body = {
      firstName,
      lastName,
      birthDate: birthDate(),
      sex: woman ? 'F' : 'M',
      phone,
      ...(chance(0.4) ? { email: `${ascii(firstName)}.${ascii(lastName)}.${i}@example.com` } : {}),
      ...(chance(0.8) ? { coverage: pick(PATIENT_COVERAGES) } : {}),
    };
    const found = (await get<Page<Patient>>(`/patients?q=${encodeURIComponent(phone)}&limit=5`)).data.find((p) => p.phone === phone);
    if (found) {
      patients.push(found);
      continue;
    }
    patients.push(await post<Patient>('/patients', body));
    created++;
    if (created % 50 === 0) console.log(`  + ${created}`);
  }
  console.log(`  ${created} créé(s), ${patients.length - created} déjà présent(s)`);

  console.log('Rendez-vous (deux prochaines semaines)');
  const services = (await get<Page<Service>>(`/appointment-types?doctorId=${doctor.id}&limit=100`)).data.filter((s) => s.isActive);
  const now = new Date();
  const slots: Slot[] = [];
  let cursor: string | null = null;
  do {
    const query = `from=${encodeURIComponent(new Date(now.getTime() + 2 * 3_600_000).toISOString())}&to=${encodeURIComponent(new Date(now.getTime() + 14 * 86_400_000).toISOString())}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const page: Page<Slot> = await get<Page<Slot>>(`/doctors/${doctor.id}/slots?${query}`);
    slots.push(...page.data);
    cursor = page.page.nextCursor;
  } while (cursor && slots.length < 2000);
  if (slots.length === 0 || services.length === 0) {
    console.log('  aucun créneau libre ou aucun soin : ouvrez des créneaux (page « Créneaux ») puis relancez.');
  } else {
    let booked = 0;
    const wanted = Math.min(Math.round(patients.length * 0.4), Math.floor(slots.length * 0.7));
    const free = [...slots];
    for (let k = 0; k < wanted && free.length > 0; k++) {
      const slot = free.splice(Math.floor(random() * free.length), 1)[0]!;
      const minutes = (Date.parse(slot.endsAt) - Date.parse(slot.startsAt)) / 60_000;
      const service = pick(services.filter((s) => s.durationMinutes <= minutes).length ? services.filter((s) => s.durationMinutes <= minutes) : services);
      const ok = await post('/appointments', {
        slotId: slot.id,
        appointmentTypeId: service.id,
        patientId: pick(patients).id,
        idempotencyKey: randomUUID(),
        ...(chance(0.3) ? { note: pick(NOTES) } : {}),
      }).catch(skipRefusal);
      if (ok) booked++;
    }
    console.log(`  + ${booked} rendez-vous`);
  }

  console.log('Liste d’attente');
  const today = new Date().toISOString().slice(0, 10);
  const in10 = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  let waiting = 0;
  for (let k = 0; k < 10; k++) {
    const ok = await post('/waitlist', { patientId: pick(patients).id, doctorId: doctor.id, fromDate: today, toDate: in10, dayPeriod: pick(['any', 'morning', 'afternoon']) }).catch(skipRefusal);
    if (ok) waiting++;
  }
  console.log(`  + ${waiting} inscrit(s)`);
  console.log('Terminé.');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
