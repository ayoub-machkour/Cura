/**
 * Documents du dossier : dépôt (format réel, taille, quota, photos nettoyées), téléchargement,
 * modification, suppression, accès (jamais le secrétariat), pagination, journaux sans contenu.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { addDays, localDate } from '@cura/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { as, createTestContext, login, PASSWORD, registerPatient, resetState, type Session, staffSession, type TestContext } from './helpers';

let ctx: TestContext;
let patient: Session;
let pid: string;

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  patient = await registerPatient(ctx.app, { firstName: 'Amina' });
  pid = patient.user.patientId!;
});

const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2048, 0x41), Buffer.from('\n%%EOF\n')]);
const META = { category: 'prescription', title: 'Ordonnance du Dr Benali', fileName: 'Ordonnance été.pdf' };
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

function upload(c: TestContext, s: Session | null, patientId: string, content: Buffer, type = 'application/pdf', meta: Record<string, string> = META) {
  return c.app.inject({
    method: 'POST',
    url: `/api/v1/patients/${patientId}/documents?${new URLSearchParams(meta)}`,
    headers: { ...(s ? as(s) : {}), 'content-type': type },
    payload: content,
  });
}
const call = (s: Session | null, method: 'GET' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: s ? as(s) : {}, ...(payload ? { payload } : {}) });

/** Fichiers présents sur le disque (hors dossier de réception). */
function storedFiles(dir = ctx.documentsDir): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((name) => join(dir, name))
    .filter((path) => statSync(path).isFile());
}

async function doctorSession(): Promise<Session> {
  const { rows } = await ctx.c.pool.query(
    `INSERT INTO doctors (first_name, last_name, specialty, registration_number) VALUES ('K', 'B', 'Médecine', 'R-' || substr(md5(random()::text), 1, 8)) RETURNING id`,
  );
  return staffSession(ctx, 'doctor', rows[0].id);
}

describe('dépôt par le patient', () => {
  it('PDF : 201, visible du médecin, fichier rangé sous des identifiants seulement, téléchargé à l’identique', async () => {
    const res = await upload(ctx, patient, pid, PDF);
    expect(res.statusCode).toBe(201);
    const doc = res.json();
    expect(doc).toMatchObject({
      patientId: pid,
      category: 'prescription',
      title: 'Ordonnance du Dr Benali',
      fileName: 'Ordonnance été.pdf',
      mimeType: 'application/pdf',
      sizeBytes: PDF.length,
      documentDate: null,
      uploadedByRole: 'patient',
    });

    // Sur le disque : <dossier>/<document>, aucun nom de patient ni de fichier.
    expect(storedFiles()).toEqual([join(ctx.documentsDir, pid, doc.id)]);
    expect(sha(readFileSync(join(ctx.documentsDir, pid, doc.id)))).toBe(sha(PDF));

    const doctor = await doctorSession();
    expect((await call(doctor, 'GET', `/patients/${pid}/documents`)).json().data.map((d: { id: string }) => d.id)).toEqual([doc.id]);
    const file = await call(doctor, 'GET', `/patients/${pid}/documents/${doc.id}/file`);
    expect(file.statusCode).toBe(200);
    expect(sha(file.rawPayload)).toBe(sha(PDF));
    expect(file.headers).toMatchObject({
      'content-type': 'application/pdf',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-disposition': `attachment; filename="Ordonnance ete.pdf"; filename*=UTF-8''${encodeURIComponent('Ordonnance été.pdf')}`,
    });
    expect(String(file.headers['content-security-policy'])).toContain('sandbox');

    const { rows } = await ctx.c.pool.query(`SELECT fields, actor_role FROM patient_medical_profile_changes WHERE patient_id = $1`, [pid]);
    expect(rows).toEqual([{ fields: ['documents'], actor_role: 'patient' }]);
  });

  it('photo JPEG : position GPS et appareil retirés avant l’enregistrement', async () => {
    const exif = Buffer.concat([Buffer.from('Exif\0\0II*\0\x08\0\0\0\0\0', 'latin1'), Buffer.from('GPS-33.5731 iPhone', 'latin1')]);
    const header = Buffer.from([0xff, 0xe1, 0, 0]);
    header.writeUInt16BE(exif.length + 2, 2);
    const photo = Buffer.concat([Buffer.from([0xff, 0xd8]), header, exif, Buffer.from([0xff, 0xda, 0, 4, 1, 0, 0x11, 0x22, 0xff, 0xd9])]);
    const res = await upload(ctx, patient, pid, photo, 'image/jpeg', { ...META, category: 'lab_result', fileName: 'IMG_2030.jpg' });
    expect(res.statusCode).toBe(201);
    const stored = readFileSync(join(ctx.documentsDir, pid, res.json().id));
    expect(stored.toString('latin1')).not.toContain('GPS');
    expect(res.json().sizeBytes).toBe(stored.length);
  });

  it.each([
    ['exécutable déguisé en PDF', Buffer.from('MZ\x90\0 this program'), 'application/pdf', 415, 'DOCUMENT_TYPE_NOT_ALLOWED'],
    ['PDF annoncé comme photo', PDF, 'image/jpeg', 422, 'DOCUMENT_TYPE_MISMATCH'],
    ['format non accepté (Word)', PDF, 'application/msword', 415, 'DOCUMENT_TYPE_NOT_ALLOWED'],
    ['page HTML', Buffer.from('<html><script>alert(1)</script>'), 'text/html', 415, 'DOCUMENT_TYPE_NOT_ALLOWED'],
    ['fichier vide', Buffer.alloc(0), 'application/pdf', 422, 'DOCUMENT_EMPTY'],
    ['photo endommagée', Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x40, 0x00, 1, 2]), 'image/jpeg', 422, 'DOCUMENT_UNREADABLE'],
    ['PDF avec script à l’ouverture', Buffer.from('%PDF-1.7\n1 0 obj << /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >> endobj\n%%EOF\n'), 'application/pdf', 422, 'DOCUMENT_ACTIVE_CONTENT'],
    ['PDF qui lance un programme', Buffer.from('%PDF-1.7\n1 0 obj << /S /Launch /F (cmd.exe) >> endobj\n%%EOF\n'), 'application/pdf', 422, 'DOCUMENT_ACTIVE_CONTENT'],
  ])('refus : %s, rien n’est gardé', async (_label, content, type, status, code) => {
    const res = await upload(ctx, patient, pid, content, type);
    expect(res.statusCode).toBe(status);
    expect(res.json().code).toBe(code);
    expect(storedFiles()).toEqual([]);
    expect((await ctx.c.pool.query(`SELECT count(*)::int AS n FROM patient_documents`)).rows[0].n).toBe(0);
  });

  it('informations invalides → 400 (titre HTML, nom de fichier avec chemin, catégorie inconnue, date future)', async () => {
    for (const meta of [
      { ...META, title: '<img src=x onerror=alert(1)>' },
      { ...META, fileName: '../../etc/passwd' },
      { ...META, category: 'virus' },
      { ...META, documentDate: '2999-01-01' },
    ]) {
      expect((await upload(ctx, patient, pid, PDF, 'application/pdf', meta)).statusCode).toBe(400);
    }
    expect(storedFiles()).toEqual([]);
  });
});

describe('taille et quota', () => {
  let small: TestContext;
  beforeAll(async () => {
    small = await createTestContext({ DOCUMENT_MAX_BYTES: '4096', DOCUMENT_QUOTA_BYTES: String(1024 * 1024) });
  });
  afterAll(async () => small.close());

  it('fichier trop gros → 413 ; dossier plein → 422 ; limites lues par l’application', async () => {
    await resetState(small);
    const me = await registerPatient(small.app);
    const id = me.user.patientId!;
    const big = await upload(small, me, id, Buffer.concat([PDF, Buffer.alloc(4096)]));
    expect(big.statusCode).toBe(413);
    expect(big.json()).toMatchObject({ code: 'DOCUMENT_TOO_LARGE', message: 'Fichier trop volumineux : 4 Ko au plus.' });

    expect((await upload(small, me, id, PDF)).statusCode).toBe(201);
    await small.c.pool.query(
      `INSERT INTO patient_documents (patient_id, category, title, file_name, mime_type, size_bytes, sha256, storage_key, uploaded_by_role)
       VALUES ($1, 'other', 'Ancien', 'a.pdf', 'application/pdf', $2, repeat('a', 64), $3, 'patient')`,
      [id, 1024 * 1024 - PDF.length - 100, `${id}/${randomUUID()}`],
    );
    const full = await upload(small, me, id, PDF);
    expect(full.statusCode).toBe(422);
    expect(full.json().code).toBe('DOCUMENT_QUOTA');
    expect(storedFiles(small.documentsDir)).toHaveLength(1);

    const usage = await small.app.inject({ method: 'GET', url: `/api/v1/patients/${id}/documents/usage`, headers: as(me) });
    expect(usage.json()).toEqual({ usedBytes: 1024 * 1024 - 100, quotaBytes: 1024 * 1024, maxFileBytes: 4096 });
  });
});

describe('gestion', () => {
  it('modifier titre, catégorie et date ; supprimer retire aussi le fichier du disque', async () => {
    const doc = (await upload(ctx, patient, pid, PDF)).json();
    const updated = await call(patient, 'PATCH', `/patients/${pid}/documents/${doc.id}`, { category: 'lab_result', title: 'Bilan sanguin', documentDate: '2026-01-05' });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ category: 'lab_result', title: 'Bilan sanguin', documentDate: '2026-01-05', fileName: META.fileName });

    expect((await call(patient, 'DELETE', `/patients/${pid}/documents/${doc.id}`)).statusCode).toBe(204);
    expect(storedFiles()).toEqual([]);
    expect((await call(patient, 'GET', `/patients/${pid}/documents/${doc.id}/file`)).statusCode).toBe(404);
    expect((await call(patient, 'DELETE', `/patients/${pid}/documents/${doc.id}`)).statusCode).toBe(404);
  });

  it('un document du médecin : le patient le voit mais ne peut ni le modifier ni le supprimer', async () => {
    const doctor = await doctorSession();
    const doc = (await upload(ctx, doctor, pid, PDF, 'application/pdf', { ...META, category: 'report', title: 'Compte rendu' })).json();
    expect(doc.uploadedByRole).toBe('doctor');
    expect((await call(patient, 'GET', `/patients/${pid}/documents`)).json().data).toHaveLength(1);
    expect((await call(patient, 'PATCH', `/patients/${pid}/documents/${doc.id}`, { category: 'other', title: 'x' })).statusCode).toBe(403);
    expect((await call(patient, 'DELETE', `/patients/${pid}/documents/${doc.id}`)).statusCode).toBe(403);
    expect((await call(doctor, 'DELETE', `/patients/${pid}/documents/${doc.id}`)).statusCode).toBe(204);
  });

  it('pagination (plus récents d’abord) et filtre par catégorie', async () => {
    for (const [i, category] of ['prescription', 'lab_result', 'prescription'].entries()) {
      expect((await upload(ctx, patient, pid, PDF, 'application/pdf', { ...META, category, title: `Doc ${i}` })).statusCode).toBe(201);
    }
    const first = (await call(patient, 'GET', `/patients/${pid}/documents?limit=2`)).json();
    expect(first.data.map((d: { title: string }) => d.title)).toEqual(['Doc 2', 'Doc 1']);
    expect(first.page.hasMore).toBe(true);
    const next = (await call(patient, 'GET', `/patients/${pid}/documents?limit=2&cursor=${first.page.nextCursor}`)).json();
    expect(next.data.map((d: { title: string }) => d.title)).toEqual(['Doc 0']);
    expect(next.page.hasMore).toBe(false);
    const prescriptions = (await call(patient, 'GET', `/patients/${pid}/documents?category=prescription`)).json();
    expect(prescriptions.data.map((d: { title: string }) => d.title)).toEqual(['Doc 2', 'Doc 0']);
  });
});

describe('notifications de documents', () => {
  const notes = async (s: Session) => (await call(s, 'GET', '/notifications')).json().data as Record<string, unknown>[];

  it('document du médecin → le patient est prévenu (catégorie, jamais le titre ni le fichier) ; pas le médecin lui-même', async () => {
    const doctor = await doctorSession();
    const doc = (await upload(ctx, doctor, pid, PDF, 'application/pdf', { ...META, category: 'report', title: 'Compte rendu' })).json();
    const list = await notes(patient);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      kind: 'document_added_by_cabinet',
      read: false,
      doctorId: null,
      appointmentId: null,
      document: { id: doc.id, category: 'report' },
      patient: { id: pid, firstName: 'Amina' },
    });
    expect(JSON.stringify(list)).not.toContain('Compte rendu');
    expect(JSON.stringify(list)).not.toContain(META.fileName);
    expect(await notes(doctor)).toEqual([]);
  });

  it('document du patient → les soignants sont prévenus, jamais le secrétariat ni l’administration (donnée de santé)', async () => {
    const doctor = await doctorSession();
    const doc = (await upload(ctx, patient, pid, PDF, 'application/pdf', { ...META, category: 'lab_result' })).json();
    expect(await notes(doctor)).toEqual([expect.objectContaining({ kind: 'document_added_by_patient', document: { id: doc.id, category: 'lab_result' } })]);
    expect(await notes(patient)).toEqual([]);
    for (const role of ['secretary', 'admin'] as const) {
      const staff = await staffSession(ctx, role);
      expect(await notes(staff)).toEqual([]);
      expect((await call(staff, 'GET', '/notifications/unread-count')).json()).toEqual({ count: 0 });
    }
  });

  it('document supprimé : sa notification disparaît aussi', async () => {
    const doctor = await doctorSession();
    const doc = (await upload(ctx, doctor, pid, PDF)).json();
    expect(await notes(patient)).toHaveLength(1);
    expect((await call(doctor, 'DELETE', `/patients/${pid}/documents/${doc.id}`)).statusCode).toBe(204);
    expect(await notes(patient)).toEqual([]);
  });

  it('événement temps réel : catégorie et rôle seulement, au patient si le médecin dépose', async () => {
    const doctor = await doctorSession();
    await upload(ctx, doctor, pid, PDF);
    const { rows } = await ctx.c.pool.query(`SELECT event_type, payload FROM outbox_events WHERE aggregate_type = 'document'`);
    expect(rows).toHaveLength(1);
    expect(rows[0].event_type).toBe('document.added');
    expect(Object.keys(rows[0].payload).sort()).toEqual(['category', 'documentId', 'patientId', 'uploadedByRole']);
  });
});

describe('accès', () => {
  it('le parent dépose pour son enfant ; un autre patient ne voit rien (404), même avec l’identifiant', async () => {
    const child = (
      await ctx.app.inject({ method: 'POST', url: '/api/v1/me/family', headers: as(patient), payload: { firstName: 'Adam', lastName: 'Amrani', birthDate: '2019-09-02', relationship: 'child' } })
    ).json().patient.id;
    const doc = (await upload(ctx, patient, child, PDF)).json();
    expect(storedFiles()).toEqual([join(ctx.documentsDir, child, doc.id)]);

    const stranger = await registerPatient(ctx.app);
    expect((await call(stranger, 'GET', `/patients/${child}/documents`)).statusCode).toBe(404);
    expect((await call(stranger, 'GET', `/patients/${child}/documents/${doc.id}/file`)).statusCode).toBe(404);
    expect((await upload(ctx, stranger, child, PDF)).statusCode).toBe(404);
    // Le document d'un autre dossier, demandé via SON propre dossier : introuvable.
    expect((await call(stranger, 'GET', `/patients/${stranger.user.patientId}/documents/${doc.id}/file`)).statusCode).toBe(404);
  });

  it('secrétariat et admin : jamais (403) ; stagiaire : lecture seule ; sans session : 401', async () => {
    const doc = (await upload(ctx, patient, pid, PDF)).json();
    for (const role of ['secretary', 'admin'] as const) {
      const staff = await staffSession(ctx, role);
      expect((await call(staff, 'GET', `/patients/${pid}/documents`)).statusCode).toBe(403);
      const file = await call(staff, 'GET', `/patients/${pid}/documents/${doc.id}/file`);
      expect(file.statusCode).toBe(403);
      expect(file.body).not.toContain('%PDF');
      expect((await upload(ctx, staff, pid, PDF)).statusCode).toBe(403);
    }

    const admin = await staffSession(ctx, 'admin');
    const tz = 'Africa/Casablanca';
    await call(admin, 'GET', '/doctors'); // la session admin est valide
    await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/doctors',
      headers: as(admin),
      payload: { firstName: 'Karim', lastName: 'Benali', specialty: 'Médecine générale', registrationNumber: 'TIT-001', timezone: tz },
    });
    const today = localDate(new Date(), tz);
    await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/team/interns',
      headers: as(admin),
      payload: { firstName: 'Yassine', lastName: 'Idrissi', email: 'yassine@cabinet.ma', password: PASSWORD, startsOn: today, endsOn: addDays(today, 30) },
    });
    const intern = await login(ctx.app, 'yassine@cabinet.ma');
    expect((await call(intern, 'GET', `/patients/${pid}/documents`)).statusCode).toBe(200);
    expect((await call(intern, 'GET', `/patients/${pid}/documents/${doc.id}/file`)).statusCode).toBe(200);
    expect((await upload(ctx, intern, pid, PDF)).statusCode).toBe(403);
    expect((await call(intern, 'DELETE', `/patients/${pid}/documents/${doc.id}`)).statusCode).toBe(403);

    expect((await call(null, 'GET', `/patients/${pid}/documents`)).statusCode).toBe(401);
    expect((await upload(ctx, null, pid, PDF)).statusCode).toBe(401);
  });
});

describe('invariants', () => {
  it('la base refuse une clé de stockage qui ne serait pas faite d’identifiants (chemin)', async () => {
    await expect(
      ctx.c.pool.query(
        `INSERT INTO patient_documents (patient_id, category, title, file_name, mime_type, size_bytes, sha256, storage_key, uploaded_by_role)
         VALUES ($1, 'other', 'x', 'a.pdf', 'application/pdf', 10, repeat('a', 64), '../../etc/passwd', 'patient')`,
        [pid],
      ),
    ).rejects.toMatchObject({ constraint: 'ck_patient_documents_storage_key' });
    await expect(
      ctx.c.pool.query(
        `INSERT INTO patient_documents (patient_id, category, title, file_name, mime_type, size_bytes, sha256, storage_key, uploaded_by_role)
         VALUES ($1, 'other', 'x', 'a.exe', 'application/x-msdownload', coalesce($2::bigint, 10), repeat('a', 64), $3, 'patient')`,
        [pid, null, `${pid}/${randomUUID()}`],
      ),
    ).rejects.toMatchObject({ constraint: 'ck_patient_documents_mime' });
  });

  it('les journaux ne contiennent ni le titre ni le nom du fichier', async () => {
    const lines: string[] = [];
    const service = ctx.c.services.documents as unknown as { deps: { logger: { info: (o: unknown, m?: string) => void } } };
    const original = service.deps.logger.info;
    service.deps.logger.info = (obj, msg) => lines.push(JSON.stringify(obj) + (msg ?? ''));
    try {
      const doc = (await upload(ctx, patient, pid, PDF, 'application/pdf', { ...META, title: 'Sérologie VIH', fileName: 'serologie-vih.pdf' })).json();
      await call(patient, 'GET', `/patients/${pid}/documents/${doc.id}/file`);
    } finally {
      service.deps.logger.info = original;
    }
    const joined = lines.join('\n');
    expect(joined).toContain('document.uploaded');
    expect(joined).toContain('document.downloaded');
    expect(joined.toLowerCase()).not.toContain('vih');
  });
});
