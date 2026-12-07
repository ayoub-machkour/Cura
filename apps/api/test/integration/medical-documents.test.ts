/**
 * Documents médicaux rédigés (ordonnance, arrêt, certificat, lettre) et papier à en-tête :
 * rédaction par le médecin, contenu validé, immuabilité (annulation seulement, par l'auteur),
 * ce que voit le patient, rattachement au compte rendu, en-tête et images (cachet et signature
 * jamais vers un patient), jamais le secrétariat.
 */
import { randomUUID } from 'node:crypto';
import { addDays, localDate } from '@cura/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { as, createTestContext, login, PASSWORD, registerPatient, resetState, seedDoctor, type Session, staffSession, type TestContext, titularSession } from './helpers';

let ctx: TestContext;
let titular: Session;
let doctorId: string;
let secretary: Session;
let patient: Session;
let pid: string;

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  ({ session: titular, doctorId } = await titularSession(ctx));
  secretary = await staffSession(ctx, 'secretary');
  patient = await registerPatient(ctx.app, { firstName: 'Amina' });
  pid = patient.user.patientId!;
});

const req = (s: Session | null, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: s ? as(s) : {}, ...(payload ? { payload } : {}) });

const PRESCRIPTION = {
  kind: 'prescription',
  content: {
    items: [
      { medication: 'Amoxicilline', dosage: '1 g', instructions: '1 comprimé matin et soir', duration: '7 jours' },
      { medication: 'Paracétamol', dosage: '1 g', instructions: 'Si fièvre, 3 fois par jour au plus', duration: null },
    ],
    notes: 'Boire beaucoup.',
  },
};
const today = () => localDate(new Date(), 'Africa/Casablanca');
const write = (s: Session, body: object, patientId = pid) => req(s, 'POST', `/patients/${patientId}/medical-documents`, body);

describe('rédaction', () => {
  it('ordonnance : 201, datée du jour, patient et auteur repris, envoyée au patient par défaut', async () => {
    const res = await write(titular, PRESCRIPTION);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      kind: 'prescription',
      doctorId,
      issuedOn: today(),
      sharedWithPatient: true,
      patient: { firstName: 'Amina', lastName: 'Benali', birthDate: '1992-03-14', sex: 'F' },
      author: { name: 'Karim Benali', asReplacement: false },
      cancelled: null,
      canCancel: true,
      content: { items: [{ medication: 'Amoxicilline', dosage: '1 g' }, { duration: null }], notes: 'Boire beaucoup.' },
    });
    const { rows } = await ctx.c.pool.query(`SELECT action FROM activity_log WHERE subject_id = $1`, [res.json().id]);
    expect(rows.map((r) => r.action)).toEqual(['medical_document.issued']);
  });

  it('arrêt de travail, certificat, lettre d’orientation : chacun avec ses règles', async () => {
    const leave = await write(titular, { kind: 'sick_leave', content: { startsOn: today(), days: 3, outings: 'not_allowed' } });
    expect(leave.statusCode).toBe(201);
    expect(leave.json().content).toEqual({ startsOn: today(), days: 3, outings: 'not_allowed', notes: null });
    expect((await write(titular, { kind: 'sick_leave', content: { startsOn: today(), days: 0, outings: 'allowed' } })).statusCode).toBe(400);

    const certificate = await write(titular, { kind: 'certificate', content: { title: 'Certificat d’aptitude au sport', body: 'Apte à la pratique du football.' } });
    expect(certificate.statusCode).toBe(201);
    const referral = await write(titular, { kind: 'referral', content: { recipient: 'Cher confrère cardiologue', body: 'Je vous adresse Mme Benali pour avis.' } });
    expect(referral.statusCode).toBe(201);
  });

  it('refusé : ordonnance vide, plus de 20 lignes, balise HTML, type inconnu, date future (422)', async () => {
    expect((await write(titular, { kind: 'prescription', content: { items: [] } })).statusCode).toBe(400);
    const many = Array.from({ length: 21 }, () => PRESCRIPTION.content.items[0]);
    expect((await write(titular, { kind: 'prescription', content: { items: many } })).statusCode).toBe(400);
    const html = { kind: 'prescription', content: { items: [{ medication: '<img src=x>', instructions: 'x' }] } };
    expect((await write(titular, html)).statusCode).toBe(400);
    expect((await write(titular, { kind: 'invoice', content: {} })).statusCode).toBe(400);
    const future = await write(titular, { ...PRESCRIPTION, issuedOn: addDays(today(), 2) });
    expect(future.statusCode).toBe(422);
    expect(future.json().code).toBe('DOCUMENT_IN_FUTURE');
  });

  it('seul un médecin rédige : patient 403, secrétariat 403, sans session 401', async () => {
    expect((await write(patient, PRESCRIPTION)).statusCode).toBe(403);
    expect((await write(secretary, PRESCRIPTION)).statusCode).toBe(403);
    expect((await req(null, 'POST', `/patients/${pid}/medical-documents`, PRESCRIPTION)).statusCode).toBe(401);
  });
});

describe('rattachement au compte rendu', () => {
  it('rédigé pendant la consultation : visible dans le suivi, sous le compte rendu', async () => {
    const consultation = (await req(titular, 'POST', `/patients/${pid}/consultations`, { reason: 'Angine' })).json();
    const res = await write(titular, { ...PRESCRIPTION, consultationId: consultation.id });
    expect(res.statusCode).toBe(201);
    const [item] = (await req(titular, 'GET', `/patients/${pid}/consultations`)).json().data;
    expect(item.medicalDocuments.map((d: { id: string }) => d.id)).toEqual([res.json().id]);
  });

  it('compte rendu d’un autre dossier : 404', async () => {
    const other = await registerPatient(ctx.app, { firstName: 'Yasmine', phone: '+212600000002' });
    const consultation = (await req(titular, 'POST', `/patients/${other.user.patientId}/consultations`, { reason: 'Avis' })).json();
    expect((await write(titular, { ...PRESCRIPTION, consultationId: consultation.id })).statusCode).toBe(404);
  });
});

describe('ce que voit le patient', () => {
  it('ses documents envoyés (contenu complet), pas ceux gardés au cabinet ; secrétariat 403 ; autre patient 404', async () => {
    const shared = (await write(titular, PRESCRIPTION)).json();
    await write(titular, { ...PRESCRIPTION, sharedWithPatient: false });

    const mine = await req(patient, 'GET', `/patients/${pid}/medical-documents`);
    expect(mine.statusCode).toBe(200);
    expect(mine.json().data.map((d: { id: string }) => d.id)).toEqual([shared.id]);
    expect(mine.json().data[0]).toMatchObject({ canCancel: false, content: { items: [{ medication: 'Amoxicilline' }, {}] } });
    expect((await req(titular, 'GET', `/patients/${pid}/medical-documents`)).json().data).toHaveLength(2);

    expect((await req(secretary, 'GET', `/patients/${pid}/medical-documents`)).statusCode).toBe(403);
    const stranger = await registerPatient(ctx.app, { firstName: 'Omar', phone: '+212600000003' });
    expect((await req(stranger, 'GET', `/patients/${pid}/medical-documents`)).statusCode).toBe(404);
  });
});

describe('annulation (jamais de modification)', () => {
  it('par son auteur, avec un motif : reste visible, marqué annulé ; une seule fois (409)', async () => {
    const doc = (await write(titular, PRESCRIPTION)).json();
    expect((await req(titular, 'POST', `/patients/${pid}/medical-documents/${doc.id}/cancel`, { reason: 'x' })).statusCode).toBe(400);
    const res = await req(titular, 'POST', `/patients/${pid}/medical-documents/${doc.id}/cancel`, { reason: 'Erreur de dosage' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ cancelled: { reason: 'Erreur de dosage' }, canCancel: false });
    expect((await req(patient, 'GET', `/patients/${pid}/medical-documents`)).json().data[0].cancelled.reason).toBe('Erreur de dosage');
    const again = await req(titular, 'POST', `/patients/${pid}/medical-documents/${doc.id}/cancel`, { reason: 'Encore' });
    expect(again.statusCode).toBe(409);
  });

  it('par quelqu’un d’autre : 403 ; la base refuse toute modification ou suppression', async () => {
    const doc = (await write(titular, PRESCRIPTION)).json();
    expect((await req(patient, 'POST', `/patients/${pid}/medical-documents/${doc.id}/cancel`, { reason: 'Je ne veux pas' })).statusCode).toBe(403);
    await expect(ctx.c.pool.query(`UPDATE medical_documents SET content = '{}' WHERE id = $1`, [doc.id])).rejects.toThrow(/immutable/);
    await expect(ctx.c.pool.query(`DELETE FROM medical_documents WHERE id = $1`, [doc.id])).rejects.toThrow(/never deleted/);
  });
});

describe('remplaçant', () => {
  it('rédige sur l’agenda du titulaire, « remplaçant » indiqué ; ne règle pas le papier à en-tête', async () => {
    const start = today();
    const email = `remplacant-${randomUUID().slice(0, 6)}@cabinet.ma`;
    await req(titular, 'POST', '/team/replacements', {
      firstName: 'Salma',
      lastName: 'Bennani',
      email,
      password: PASSWORD,
      specialty: 'Médecine générale',
      registrationNumber: `REP-${randomUUID().slice(0, 6)}`,
      startsOn: start,
      endsOn: addDays(start, 14),
    });
    const rep = await login(ctx.app, email);
    const res = await write(rep, PRESCRIPTION);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ doctorId, author: { name: 'Salma Bennani', asReplacement: true } });
    expect((await req(rep, 'PUT', `/doctors/${doctorId}/letterhead`, { footer: 'X' })).statusCode).toBe(403);
    expect((await req(rep, 'GET', `/doctors/${doctorId}/letterhead/stamp`)).statusCode).toBe(403);
  });
});

describe('papier à en-tête', () => {
  // PNG 1×1 valide.
  const PNG = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5d4a1f50000000049454e44ae426082',
    'hex',
  );
  const putImage = (s: Session, image: string, body: Buffer, type = 'image/png') =>
    ctx.app.inject({ method: 'PUT', url: `/api/v1/doctors/${doctorId}/letterhead/${image}`, headers: { ...as(s), 'content-type': type }, payload: body });

  it('vide au départ (identité du médecin reprise), réglé par le titulaire, lu par tout compte connecté', async () => {
    const empty = (await req(patient, 'GET', `/doctors/${doctorId}/letterhead`)).json();
    expect(empty).toMatchObject({ firstName: 'Karim', lastName: 'Benali', paperSize: 'A5', titleLines: null, hasLogo: false, hasStamp: false });

    const body = { titleLines: 'Lauréat de la Faculté de médecine de Rabat', arabicLines: 'الدكتور كريم بنعلي', inpe: '123456789', footer: 'Sur rendez-vous', paperSize: 'A4' };
    const saved = await req(titular, 'PUT', `/doctors/${doctorId}/letterhead`, body);
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject(body);
    expect((await req(titular, 'PUT', `/doctors/${doctorId}/letterhead`, { inpe: '12-AB' })).statusCode).toBe(400);
    expect((await req(secretary, 'PUT', `/doctors/${doctorId}/letterhead`, body)).statusCode).toBe(403);

    // N° d'Ordre corrigé par le médecin lui-même ; jamais celui d'un autre médecin.
    const fixed = await req(titular, 'PUT', `/doctors/${doctorId}/letterhead`, { ...body, registrationNumber: '14523' });
    expect(fixed.json().registrationNumber).toBe('14523');
    const other = await seedDoctor(ctx.c.pool);
    const { rows } = await ctx.c.pool.query<{ r: string }>(`SELECT registration_number AS r FROM doctors WHERE id = $1`, [other]);
    const taken = await req(titular, 'PUT', `/doctors/${doctorId}/letterhead`, { ...body, registrationNumber: rows[0]!.r });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().code).toBe('REGISTRATION_TAKEN');
    expect((await req(titular, 'GET', `/doctors/${doctorId}/letterhead`)).json().registrationNumber).toBe('14523');
  });

  it('logo, cachet, signature : format vérifié sur le contenu ; cachet et signature jamais vers un patient', async () => {
    expect((await putImage(titular, 'logo', PNG)).json().hasLogo).toBe(true);
    expect((await putImage(titular, 'stamp', PNG)).json().hasStamp).toBe(true);
    expect((await putImage(titular, 'signature', Buffer.from('%PDF-1.7 pas une image'), 'image/png')).statusCode).toBe(415);
    expect((await putImage(secretary, 'logo', PNG)).statusCode).toBe(403);
    expect((await putImage(titular, 'logo', Buffer.alloc(600 * 1024, 1))).statusCode).toBe(413);

    const logo = await req(patient, 'GET', `/doctors/${doctorId}/letterhead/logo`);
    expect(logo.statusCode).toBe(200);
    expect(logo.headers['content-type']).toBe('image/png');
    expect(logo.rawPayload.equals(PNG)).toBe(true);
    expect((await req(patient, 'GET', `/doctors/${doctorId}/letterhead/stamp`)).statusCode).toBe(403);
    expect((await req(titular, 'GET', `/doctors/${doctorId}/letterhead/stamp`)).statusCode).toBe(200);
    expect((await req(titular, 'GET', `/doctors/${doctorId}/letterhead/signature`)).statusCode).toBe(404);

    const removed = await req(titular, 'DELETE', `/doctors/${doctorId}/letterhead/stamp`);
    expect(removed.json().hasStamp).toBe(false);
    expect((await req(titular, 'GET', `/doctors/${doctorId}/letterhead/stamp`)).statusCode).toBe(404);
  });

  it('image inconnue : 400 ; médecin inconnu : 404', async () => {
    expect((await putImage(titular, 'photo', PNG)).statusCode).toBe(400);
    expect((await req(patient, 'GET', `/doctors/${randomUUID()}/letterhead`)).statusCode).toBe(404);
  });
});
