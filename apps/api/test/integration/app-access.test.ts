/**
 * Accès à l'application : traçable (qui a généré le code, qui l'a utilisé), signalé au patient
 * par email, et révocable par le médecin. Scénario redouté : un membre du personnel génère le
 * code et l'active lui-même avec sa propre adresse pour lire le dossier depuis l'application.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { as, cookiesOf, createTestContext, PASSWORD, registerPatient, resetState, seedDoctor, type Session, staffSession, type TestContext } from './helpers';

let ctx: TestContext;
let secretary: Session;
let doctor: Session;

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  ctx.email.sent.length = 0;
  secretary = await staffSession(ctx, 'secretary');
  doctor = await staffSession(ctx, 'doctor', await seedDoctor(ctx.c.pool));
});

const BIRTH_DATE = '1958-04-12';

async function deskPatient(email: string | null = 'fatima.zahra@exemple.ma'): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/patients',
    headers: as(secretary),
    payload: { firstName: 'Fatima', lastName: 'Zahra', birthDate: BIRTH_DATE, phone: '+212600000777', ...(email ? { email } : {}) },
  });
  expect(res.statusCode).toBe(201);
  return res.json().id;
}
const invite = async (patientId: string, s: Session = secretary): Promise<string> =>
  (await ctx.app.inject({ method: 'POST', url: `/api/v1/patients/${patientId}/invitations`, headers: as(s) })).json().code;
const claim = (code: string, email: string) =>
  ctx.app.inject({ method: 'POST', url: '/api/v1/auth/claim', payload: { code, birthDate: BIRTH_DATE, email, password: PASSWORD } });
const access = (patientId: string, s: Session = doctor) => ctx.app.inject({ method: 'GET', url: `/api/v1/patients/${patientId}/app-access`, headers: as(s) });
const revoke = (patientId: string, userId: string, s: Session = doctor) =>
  ctx.app.inject({ method: 'DELETE', url: `/api/v1/patients/${patientId}/app-access/${userId}`, headers: as(s) });
const journal = async (patientId: string) =>
  (await ctx.c.pool.query(`SELECT action, actor_role AS role FROM activity_log WHERE patient_id = $1 ORDER BY at`, [patientId])).rows;

describe('accès à l’application : traçabilité, alerte et retrait', () => {
  it('code activé avec une autre adresse : le patient est prévenu, le dossier montre qui et grâce à quel code ; le médecin retire l’accès ; le vrai patient réactive', async () => {
    const patientId = await deskPatient();
    const code = await invite(patientId);

    // Code en attente : visible dans le dossier, avec son auteur.
    const pending = (await access(patientId, secretary)).json();
    expect(pending.entries).toEqual([]);
    expect(pending.pendingCode).toMatchObject({ issuedBy: { label: secretary.user.email, role: 'secretary' } });

    // Activé avec l'adresse de quelqu'un d'autre que le patient.
    const intruder = await claim(code, 'intrus.cabinet@exemple.ma');
    expect(intruder.statusCode).toBe(201);
    const intruderSession: Session = { user: intruder.json().user, csrf: intruder.json().csrfToken, cookies: cookiesOf(intruder) };

    // Alerte à l'email du dossier, jamais à l'adresse qui vient d'obtenir l'accès.
    expect(ctx.email.sent.map((m) => m.to)).toEqual(['fatima.zahra@exemple.ma']);
    const alert = ctx.email.sent[0]!;
    expect(alert.text).toContain('Un compte de l’application a été activé aujourd’hui pour le dossier de Fatima, avec l’adresse in***@exemple.ma.');
    expect(alert.text).toContain('prévenez le cabinet');
    expect(alert.text).not.toContain('intrus.cabinet@exemple.ma');

    // Le dossier montre l'accès : email masqué, code généré par qui.
    const view = (await access(patientId)).json();
    expect(view.pendingCode).toBeNull();
    expect(view.entries).toEqual([
      expect.objectContaining({
        kind: 'own_account',
        email: 'in***@exemple.ma',
        relationship: null,
        code: expect.objectContaining({ issuedBy: { label: secretary.user.email, role: 'secretary' } }),
      }),
    ]);

    // Le secrétariat voit, mais ne peut pas retirer l'accès (ni effacer une trace).
    expect((await revoke(patientId, intruder.json().user.id, secretary)).statusCode).toBe(403);
    // Le médecin le retire : sessions coupées tout de suite.
    expect((await revoke(patientId, intruder.json().user.id)).statusCode).toBe(204);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/patients/me', headers: as(intruderSession) })).statusCode).toBe(401);
    expect((await access(patientId)).json().entries).toEqual([]);
    expect((await revoke(patientId, intruder.json().user.id)).statusCode).toBe(404);

    // Le vrai patient active son compte avec un nouveau code.
    const real = await claim(await invite(patientId), 'fatima.zahra@exemple.ma');
    expect(real.statusCode).toBe(201);
    expect((await access(patientId)).json().entries).toEqual([expect.objectContaining({ kind: 'own_account', email: 'fa***@exemple.ma' })]);

    // Journal : chaque code généré et le retrait, avec le rôle de leur auteur.
    expect(await journal(patientId)).toEqual([
      { action: 'patient.created', role: 'secretary' },
      { action: 'invitation.created', role: 'secretary' },
      { action: 'app_access.revoked', role: 'doctor' },
      { action: 'invitation.created', role: 'secretary' },
    ]);
  });

  it('dossier rattaché au compte famille d’un proche : alerte au patient, accès visible et retirable sans supprimer le compte du proche', async () => {
    const patientId = await deskPatient();
    const son = await registerPatient(ctx.app, { email: 'fils.zahra@exemple.ma' });
    const code = await invite(patientId);
    const linked = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/me/family/link',
      headers: as(son),
      payload: { code, birthDate: BIRTH_DATE, relationship: 'parent' },
    });
    expect(linked.statusCode).toBe(201);
    expect(ctx.email.sent.map((m) => m.to)).toEqual(['fatima.zahra@exemple.ma']);
    expect(ctx.email.sent[0]!.text).toContain('rattaché aujourd’hui au compte famille fi***@exemple.ma');

    expect((await access(patientId)).json().entries).toEqual([
      expect.objectContaining({ kind: 'family', email: 'fi***@exemple.ma', relationship: 'parent', code: expect.objectContaining({ issuedBy: expect.anything() }) }),
    ]);
    expect((await revoke(patientId, son.user.id)).statusCode).toBe(204);
    expect((await access(patientId)).json().entries).toEqual([]);
    // Le proche garde son propre compte.
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/patients/me', headers: as(son) })).statusCode).toBe(200);
  });

  it('dossier sans email : pas d’alerte possible, mais l’accès reste visible dans le dossier ; un échec d’envoi ne bloque jamais l’activation', async () => {
    const patientId = await deskPatient(null);
    expect((await claim(await invite(patientId), 'fatima@exemple.ma')).statusCode).toBe(201);
    expect(ctx.email.sent).toEqual([]);
    expect((await access(patientId)).json().entries).toHaveLength(1);

    const other = await deskPatient('autre@exemple.ma');
    ctx.email.failNext = 1;
    expect((await claim(await invite(other), 'quelquun@exemple.ma')).statusCode).toBe(201);
  });

  it('patient inconnu : 404 ; un patient ne peut pas consulter cette liste', async () => {
    expect((await access('3f1c2a6e-8b4d-4c1a-9e2f-1a2b3c4d5e6f')).statusCode).toBe(404);
    const patient = await registerPatient(ctx.app);
    expect((await access(patient.user.patientId!, patient)).statusCode).toBe(403);
  });
});

describe('bloquer un compte de l’application (abus)', () => {
  const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(256, 0x41), Buffer.from('\n%%EOF\n')]);
  const upload = (s: Session, patientId: string) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/documents?${new URLSearchParams({ category: 'other', title: 'Fichier', fileName: 'f.pdf' })}`,
      headers: { ...as(s), 'content-type': 'application/pdf' },
      payload: PDF,
    });
  const block = (patientId: string, userId: string, payload: object, s: Session = doctor) =>
    ctx.app.inject({ method: 'POST', url: `/api/v1/patients/${patientId}/app-access/${userId}/block`, headers: as(s), payload });
  const unblock = (patientId: string, userId: string, s: Session = doctor) =>
    ctx.app.inject({ method: 'POST', url: `/api/v1/patients/${patientId}/app-access/${userId}/unblock`, headers: as(s) });
  const login = (email: string) => ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password: PASSWORD } });

  it('le médecin bloque : sessions coupées, connexion refusée avec un message clair, documents envoyés retirés ; il débloque', async () => {
    const patient = await registerPatient(ctx.app, { email: 'abus@exemple.ma' });
    const pid = patient.user.patientId!;
    expect((await upload(patient, pid)).statusCode).toBe(201);
    expect((await upload(patient, pid)).statusCode).toBe(201);
    const byDoctor = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/patients/${pid}/documents?${new URLSearchParams({ category: 'report', title: 'Compte rendu', fileName: 'cr.pdf' })}`,
      headers: { ...as(doctor), 'content-type': 'application/pdf' },
      payload: PDF,
    });
    expect(byDoctor.statusCode).toBe(201);

    // Le secrétariat ne bloque pas ; un motif est obligatoire.
    expect((await block(pid, patient.user.id, { reason: 'Images sans rapport' }, secretary)).statusCode).toBe(403);
    expect((await block(pid, patient.user.id, { reason: '' })).statusCode).toBe(400);

    const res = await block(pid, patient.user.id, { reason: 'Images sans rapport avec le suivi', deleteDocuments: true });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ deletedDocuments: 2 });
    expect((await block(pid, patient.user.id, { reason: 'encore' })).json().code).toBe('ALREADY_BLOCKED');

    // Session ouverte coupée ; connexion refusée avec le motif général (jamais le détail du cabinet).
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: as(patient) })).statusCode).toBe(401);
    const refused = await login('abus@exemple.ma');
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ code: 'ACCOUNT_BLOCKED' });
    expect(refused.body).not.toContain('Images');

    // Le dossier montre le blocage (motif pour le cabinet) ; le document du médecin reste.
    const view = (await access(pid)).json();
    expect(view.entries).toEqual([expect.objectContaining({ userId: patient.user.id, blocked: { at: expect.any(String), reason: 'Images sans rapport avec le suivi' } })]);
    const docs = (await ctx.app.inject({ method: 'GET', url: `/api/v1/patients/${pid}/documents`, headers: as(doctor) })).json().data;
    expect(docs.map((d: { title: string }) => d.title)).toEqual(['Compte rendu']);
    expect((await journal(pid)).map((r) => r.action)).toContain('app_access.blocked');

    expect((await unblock(pid, patient.user.id)).statusCode).toBe(204);
    expect((await login('abus@exemple.ma')).statusCode).toBe(200);
    expect((await access(pid)).json().entries[0].blocked).toBeNull();
    expect((await unblock(pid, patient.user.id)).json().code).toBe('NOT_BLOCKED');
  });

  it('un compte qui n’accède pas à ce dossier → 404 (on ne bloque pas n’importe qui depuis n’importe quel dossier)', async () => {
    const a = await registerPatient(ctx.app);
    const b = await registerPatient(ctx.app);
    expect((await block(a.user.patientId!, b.user.id, { reason: 'Abus constaté' })).statusCode).toBe(404);
    expect((await block(a.user.patientId!, secretary.user.id, { reason: 'Abus constaté' })).statusCode).toBe(404);
  });
});
