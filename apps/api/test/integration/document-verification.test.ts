/**
 * Un papier imprimé porte un code (et un QR code) : n'importe qui (pharmacie, employeur, assurance)
 * vérifie sans compte qu'il a bien été délivré par le cabinet, et s'il a été annulé. Jamais le
 * contenu médical ; on ne devine pas un code en essayant (débit limité).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { as, createTestContext, registerPatient, resetState, type Session, type TestContext, titularSession } from './helpers';

let ctx: TestContext;
let titular: Session;
let pid: string;

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  ({ session: titular } = await titularSession(ctx));
  pid = (await registerPatient(ctx.app, { firstName: 'Amina', lastName: 'Amrani' })).user.patientId!;
});

const PRESCRIPTION = {
  kind: 'prescription',
  content: {
    items: [
      { medication: 'Paracétamol', dosage: '1 g', instructions: 'Si fièvre', duration: null },
      { medication: 'Amoxicilline', dosage: '1 g', instructions: 'Matin et soir', duration: '6 jours' },
    ],
    notes: null,
  },
};
const verify = (code: string) => ctx.app.inject({ method: 'GET', url: `/api/v1/public/medical-documents/${encodeURIComponent(code)}` });

describe('vérifier un document imprimé', () => {
  it('sans compte : authentique, médecin, date, initiales, nombre de lignes ; rien du contenu médical', async () => {
    const created = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/patients/${pid}/medical-documents`,
      headers: as(titular),
      payload: PRESCRIPTION,
    });
    expect(created.statusCode).toBe(201);
    const { id, verificationCode, issuedOn } = created.json();
    expect(verificationCode).toMatch(/^[0-9A-HJKMNP-TV-Z]{16}$/);

    // Recopié à la main : minuscules et tirets acceptés.
    const typed = verificationCode.toLowerCase().match(/.{4}/g).join('-');
    const res = await verify(typed);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      status: 'valid',
      kind: 'prescription',
      issuedOn,
      doctor: expect.objectContaining({ lastName: 'Benali' }),
      replacement: null,
      patientInitials: 'A. A.',
      lineCount: 2,
      cancelledOn: null,
    });
    expect(res.body).not.toMatch(/Paracétamol|Amoxicilline|Amina|Amrani/);

    // Annulé par le médecin : la vérification le dit.
    const cancel = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/patients/${pid}/medical-documents/${id}/cancel`,
      headers: as(titular),
      payload: { reason: 'Erreur de dosage' },
    });
    expect(cancel.statusCode).toBe(200);
    const after = (await verify(verificationCode)).json();
    expect(after).toMatchObject({ status: 'cancelled', cancelledOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(JSON.stringify(after)).not.toContain('dosage');
  });

  it('chaque document a son propre code ; code inconnu → 404, code mal formé → 400', async () => {
    const codes = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const res = await ctx.app.inject({ method: 'POST', url: `/api/v1/patients/${pid}/medical-documents`, headers: as(titular), payload: PRESCRIPTION });
      codes.add(res.json().verificationCode);
    }
    expect(codes.size).toBe(3);
    // Fixé à la création : la base refuse de le changer.
    await expect(ctx.c.pool.query(`UPDATE medical_documents SET verification_code = 'ABCDEFGHJKMNPQRS'`)).rejects.toThrow(/immutable/);
    expect((await verify('ZZZZZZZZZZZZZZZZ')).statusCode).toBe(404);
    expect((await verify('ABC')).statusCode).toBe(400);
    expect((await verify('UUUUUUUUUUUUUUUU')).statusCode).toBe(400);
  });
});
