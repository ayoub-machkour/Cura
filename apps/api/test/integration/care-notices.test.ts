/**
 * Le patient est prévenu de ce que son médecin lui a rédigé : document envoyé dans l'application,
 * résumé de consultation (une seule fois, quand il apparaît). Rien pour un document gardé au cabinet.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { as, createTestContext, registerPatient, resetState, type Session, type TestContext, titularSession } from './helpers';
import { careNoticeText } from '../../src/modules/notifications/care-notices';

let ctx: TestContext;
let titular: Session;
let doctorId: string;
let patient: Session;
let pid: string;

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  ({ session: titular, doctorId } = await titularSession(ctx));
  patient = await registerPatient(ctx.app, { firstName: 'Amina' });
  pid = patient.user.patientId!;
  ctx.push.sent.length = 0;
  await req(patient, 'PUT', '/me/push-tokens', { token: 'ExponentPushToken[Amina-abcdefgh]', platform: 'android' });
});

const req = (s: Session, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: as(s), ...(payload ? { payload } : {}) });

const PRESCRIPTION = {
  kind: 'prescription',
  content: { items: [{ medication: 'Paracétamol', dosage: '1 g', instructions: 'Si fièvre', duration: null }], notes: null },
};
const notes = async () => (await req(patient, 'GET', '/notifications')).json().data as Record<string, unknown>[];

describe('le patient est prévenu', () => {
  it('ordonnance envoyée dans l’application : notification et téléphone ; gardée au cabinet : rien', async () => {
    const kept = await req(titular, 'POST', `/patients/${pid}/medical-documents`, { ...PRESCRIPTION, sharedWithPatient: false });
    expect(kept.statusCode).toBe(201);
    expect(await notes()).toEqual([]);

    const sent = await req(titular, 'POST', `/patients/${pid}/medical-documents`, PRESCRIPTION);
    expect(sent.statusCode).toBe(201);
    expect(await notes()).toEqual([
      expect.objectContaining({
        kind: 'medical_document_written',
        doctorId,
        medicalDocument: { id: sent.json().id, kind: 'prescription' },
        consultationId: null,
        read: false,
      }),
    ]);
    expect(ctx.push.sent).toEqual([
      expect.objectContaining({
        to: 'ExponentPushToken[Amina-abcdefgh]',
        title: 'Ordonnance du Dr Benali',
        data: { type: 'care_notice', patientId: pid },
      }),
    ]);
    // Aucun contenu médical dans le texte envoyé au téléphone.
    expect(JSON.stringify(ctx.push.sent)).not.toContain('Paracétamol');
  });

  it('résumé de consultation : prévenu quand il apparaît, pas à chaque correction', async () => {
    const created = await req(titular, 'POST', `/patients/${pid}/consultations`, { diagnosis: 'Angine' });
    expect(created.statusCode).toBe(201);
    expect(await notes()).toEqual([]);

    const id = created.json().id;
    const report = { reason: null, examination: null, diagnosis: 'Angine', plan: null };
    expect((await req(titular, 'PUT', `/patients/${pid}/consultations/${id}`, { ...report, patientSummary: 'Repos 3 jours.' })).statusCode).toBe(200);
    expect((await req(titular, 'PUT', `/patients/${pid}/consultations/${id}`, { ...report, patientSummary: 'Repos 4 jours.' })).statusCode).toBe(200);

    expect(await notes()).toEqual([expect.objectContaining({ kind: 'visit_summary_written', consultationId: id, medicalDocument: null })]);
    expect(ctx.push.sent.map((m) => m.title)).toEqual(['Résumé de votre consultation']);
    expect(JSON.stringify(ctx.push.sent)).not.toContain('Repos');
  });
});

describe('règlement en darija', () => {
  it('une phrase arabe sans nom ni mot en français, montants en درهم', () => {
    const notice = {
      kind: 'payment_received' as const,
      patientId: 'p',
      doctorId: 'd',
      invoiceId: 'i',
      paymentId: 'x',
      amountCents: 20000,
      remainingCents: 5000,
    };
    const names = { patientFirstName: 'Leila', doctorLastName: 'Benali' };
    const partial = careNoticeText(notice, names, 'ar');
    expect(partial.body).toBe('شكرا على الثقة ديالك، خلصتي 200 درهم وباقي ليك 50 درهم حتى المرة الجاية إن شاء الله.');
    expect(`${partial.title}${partial.body}`).not.toMatch(/[A-Za-z]/);
    expect(careNoticeText({ ...notice, remainingCents: 0 }, names, 'ar').body).toBe(
      'شكرا على الثقة ديالك، خلصتي 200 درهم وكلشي مخلص. الله يعطيك الصحة.',
    );
  });
});
