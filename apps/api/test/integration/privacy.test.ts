/**
 * Mes données : export (moi et mes proches, rien d'interne), suppression du compte différée de 30 jours,
 * annulable, confirmée par email, puis effective : plus de connexion, dossier conservé au cabinet.
 */
import { randomUUID } from 'node:crypto';
import { ACCOUNT_DELETION_DAYS } from '@cura/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Clock } from '../../src/common/clock';
import { deletionEmail } from '../../src/modules/privacy/privacy.service';
import {
  as,
  createTestContext,
  PASSWORD,
  registerPatient,
  resetState,
  seedAppointmentType,
  seedDoctor,
  seedSlots,
  type Session,
  staffSession,
  type TestContext,
} from './helpers';

const START = new Date('2030-06-20T08:00:00Z');
let now = START;
const clock: Clock = { now: () => now };

let ctx: TestContext;
let amina: Session;
let email: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { clock });
});
afterAll(async () => ctx.close());

beforeEach(async () => {
  now = START;
  await resetState(ctx);
  email = `amina-${randomUUID().slice(0, 8)}@cura.test`;
  amina = await registerPatient(ctx.app, { email });
  ctx.email.sent.length = 0;
});

const call = (method: 'GET' | 'POST' | 'DELETE', url: string, s: Session, payload?: object) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: as(s), ...(payload ? { payload } : {}) });
const login = (password = PASSWORD) => ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password } });

describe('export de mes données', () => {
  it('moi et mes proches : identité, rendez-vous, santé, documents, liste d’attente ; aucun identifiant interne', async () => {
    const child = (
      await call('POST', '/me/family', amina, { firstName: 'Yasmine', lastName: 'Amrani', birthDate: '2016-05-10', relationship: 'child' })
    ).json().patient.id;
    const doctorId = await seedDoctor(ctx.c.pool, 'UTC');
    const typeId = await seedAppointmentType(ctx.c.pool);
    const [slot] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-21T09:00:00Z'), 1)) as [string];
    expect((await call('POST', '/appointments', amina, { slotId: slot, appointmentTypeId: typeId, idempotencyKey: randomUUID(), patientId: child })).statusCode).toBe(201);
    await call('POST', '/waitlist', amina, { doctorId, fromDate: '2030-06-22', toDate: '2030-06-25' });

    const res = await call('GET', '/me/data-export', amina);
    expect(res.statusCode).toBe(200);
    const data = res.json();
    // Fuseau du cabinet (celui de son médecin, ici UTC) ; heures avec leur décalage.
    expect(data).toMatchObject({ format: 'cura-mes-donnees/2', timeZone: 'UTC', language: 'fr', exportedAt: '2030-06-20T08:00:00+00:00' });
    expect(data.account).toEqual({ email, createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+00:00$/) });
    expect(data.people.map((p: { identity: { firstName: string }; relationship: string | null; relationshipLabel: string | null }) => [p.identity.firstName, p.relationship, p.relationshipLabel])).toEqual([
      ['Amina', null, null],
      ['Yasmine', 'child', 'Enfant'],
    ]);
    expect(data.people[1].appointments).toEqual([
      {
        startsAt: '2030-06-21T09:00:00+00:00',
        endsAt: '2030-06-21T09:20:00+00:00',
        care: 'Consultation',
        doctor: 'Dr Karim Alaoui',
        status: 'confirmed',
        statusLabel: 'Confirmé',
        walkIn: false,
        bookedFrom: 'mobile',
        bookedFromLabel: 'Depuis l’application',
      },
    ]);
    expect(data.people[0].waitlist).toEqual([
      expect.objectContaining({ from: '2030-06-22', to: '2030-06-25', moment: 'any', momentLabel: 'Toute la journée', status: 'waiting', statusLabel: 'En attente' }),
    ]);
    const raw = res.body;
    for (const internal of [child, amina.user.patientId!, doctorId, typeId, slot, 'password', 'storage', 'fileName']) expect(raw).not.toContain(internal);
  });

  it('réservé au patient', async () => {
    expect((await call('GET', '/me/data-export', await staffSession(ctx, 'secretary'))).statusCode).toBe(403);
  });
});

describe('suppression du compte', () => {
  it('mot de passe redemandé, 30 jours annulables avec email ; à l’échéance le compte disparaît, le dossier reste', async () => {
    expect((await call('GET', '/me/account-deletion', amina)).json()).toEqual({ pending: null });
    const wrong = await call('POST', '/me/account-deletion', amina, { password: 'pas-le-bon' });
    expect(wrong.statusCode).toBe(422);
    expect(wrong.json().code).toBe('WRONG_PASSWORD');

    const asked = await call('POST', '/me/account-deletion', amina, { password: PASSWORD });
    const dueAt = new Date(START.getTime() + ACCOUNT_DELETION_DAYS * 86_400_000).toISOString();
    expect(asked.json()).toEqual({ pending: { requestedAt: START.toISOString(), dueAt } });
    expect(ctx.email.sent).toEqual([expect.objectContaining({ to: email, subject: expect.stringContaining('Suppression de votre compte prévue le') })]);

    // Pendant le délai : tout fonctionne, la demande s'annule.
    expect((await login()).statusCode).toBe(200);
    expect((await call('DELETE', '/me/account-deletion', amina)).json()).toEqual({ pending: null });
    now = new Date(START.getTime() + (ACCOUNT_DELETION_DAYS + 1) * 86_400_000);
    expect(await ctx.c.services.privacy.sweep()).toBe(0);
    expect((await login()).statusCode).toBe(200);

    // Nouvelle demande, puis l'échéance passe.
    now = START;
    await call('POST', '/me/account-deletion', amina, { password: PASSWORD });
    now = new Date(START.getTime() + ACCOUNT_DELETION_DAYS * 86_400_000 - 60_000);
    expect(await ctx.c.services.privacy.sweep()).toBe(0);
    now = new Date(START.getTime() + ACCOUNT_DELETION_DAYS * 86_400_000 + 60_000);
    expect(await ctx.c.services.privacy.sweep()).toBe(1);

    expect((await login()).statusCode).toBe(401);
    const { rows } = await ctx.c.pool.query(`SELECT first_name FROM patients WHERE id = $1`, [amina.user.patientId]);
    expect(rows).toEqual([{ first_name: 'Amina' }]);
    // L'adresse est libérée : la patiente peut recréer un compte avec le même email.
    expect((await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: `compte-supprime-${amina.user.id}@cura.invalid`, password: PASSWORD } })).statusCode).toBe(401);
    const again = await registerPatient(ctx.app, { email });
    expect(again.user.patientId).not.toBe(amina.user.patientId);
  });

  it('email de confirmation en darija', () => {
    const mail = deletionEmail({ clinicName: 'Cabinet Atlas', dueAt: new Date('2030-07-20T08:00:00Z'), locale: 'ar' });
    expect(mail.html).toContain('dir="rtl"');
    expect(mail.text).toContain('الملف الطبي ديالك كيبقى عند العيادة');
  });
});
