/**
 * Encaissement : le MÉDECIN déclare les actes (la note), l'accueil est prévenu et encaisse ; note
 * payée en une fois, en plusieurs fois ou gratuite ; restes à payer ; caisse du jour ; annulations
 * tracées (jamais d'effacement) ; qui a le droit ; garanties tenues par la base elle-même.
 */
import { addDays, localDate } from '@cura/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  as,
  createTestContext,
  login,
  PASSWORD,
  registerPatient,
  resetState,
  seedAppointmentType,
  seedDoctor,
  seedSlots,
  type Session,
  staffSession,
  type TestContext,
  titularSession,
  tomorrowAt10,
} from './helpers';

let ctx: TestContext;
let titular: Session;
let doctorId: string;
let secretary: Session;
let patient: Session;
let pid: string;
let typeId: string;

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
  typeId = await seedAppointmentType(ctx.c.pool);
  await ctx.c.pool.query(`UPDATE appointment_types SET default_price_cents = 25000 WHERE id = $1`, [typeId]);
});

const req = (s: Session | null, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: s ? as(s) : {}, ...(payload ? { payload } : {}) });

const today = () => localDate(new Date(), 'Africa/Casablanca');

/** Patient arrivé sans rendez-vous ; vu par le médecin si demandé. */
async function visit(patientId = pid, complete = true): Promise<string> {
  const walkIn = await req(secretary, 'POST', '/walk-ins', { patientId, doctorId, appointmentTypeId: typeId });
  expect(walkIn.statusCode).toBe(201);
  const id: string = walkIn.json().id;
  if (complete) {
    expect((await req(titular, 'POST', `/appointments/${id}/start`)).statusCode).toBe(200);
    expect((await req(titular, 'POST', `/appointments/${id}/complete`)).statusCode).toBe(200);
  }
  return id;
}

const consultation = (unitPriceCents = 25000) => [{ label: 'Consultation', quantity: 1, unitPriceCents, appointmentTypeId: typeId }];
const bill = (s: Session, body: object, patientId = pid) => req(s, 'POST', `/patients/${patientId}/invoices`, body);
const cash = (s: Session, date = today()) => req(s, 'GET', `/billing/day?doctorId=${doctorId}&date=${date}`);

describe('encaisser une visite', () => {
  it('payée en entier : note numérotée, payée, tracée ; la visite quitte « à encaisser »', async () => {
    const appointmentId = await visit();
    const before = (await cash(secretary)).json();
    expect(before.toBill).toEqual([
      expect.objectContaining({ appointmentId, typeLabel: 'Consultation', priceCents: 25000, status: 'completed', patient: expect.objectContaining({ id: pid }) }),
    ]);

    const res = await bill(titular, { appointmentId, items: consultation(), payment: { amountCents: 25000, method: 'cash' } });
    expect(res.statusCode).toBe(201);
    const inv = res.json();
    expect(inv).toMatchObject({
      number: `${today().slice(0, 4)}-000001`,
      status: 'paid',
      currency: 'MAD',
      totalCents: 25000,
      paidCents: 25000,
      dueCents: 0,
      isFree: false,
      doctor: { id: doctorId, name: 'Karim Benali' },
      appointment: { id: appointmentId },
      items: [{ label: 'Consultation', quantity: 1, unitPriceCents: 25000, lineTotalCents: 25000 }],
      payments: [{ amountCents: 25000, method: 'cash', cancelled: null, canCancel: true }],
      voided: null,
      canVoid: false,
    });
    const { rows } = await ctx.c.pool.query(`SELECT action FROM activity_log WHERE subject_id = $1`, [inv.id]);
    expect(rows.map((r) => r.action).sort()).toEqual(['invoice.issued', 'payment.received']);

    const after = (await cash(secretary)).json();
    expect(after.toBill).toEqual([]);
    expect(after.collected).toEqual({ totalCents: 25000, count: 1, byMethod: { cash: 25000, card: 0, check: 0, transfer: 0 } });
    expect(after.billed).toEqual({ count: 1, totalCents: 25000, dueCents: 0, free: 0 });
    expect(after.payments).toEqual([expect.objectContaining({ invoiceNumber: inv.number, amountCents: 25000, method: 'cash' })]);

    // Numéros continus.
    const second = await bill(titular, { appointmentId: await visit(), items: consultation() });
    expect(second.json().number).toBe(`${today().slice(0, 4)}-000002`);
  });

  it('payée en partie, puis le reste plus tard : état et reste à payer suivis ; trop payé refusé', async () => {
    const appointmentId = await visit();
    const items = [...consultation(), { label: 'ECG', quantity: 1, unitPriceCents: 15000 }];
    const first = await bill(titular, { appointmentId, items, payment: { amountCents: 10000, method: 'cash' } });
    expect(first.json()).toMatchObject({ status: 'partially_paid', totalCents: 40000, paidCents: 10000, dueCents: 30000 });
    const invoiceId: string = first.json().id;

    const outstanding = (await req(secretary, 'GET', `/billing/outstanding?doctorId=${doctorId}`)).json();
    expect(outstanding.data.map((i: { id: string }) => i.id)).toEqual([invoiceId]);

    const over = await req(secretary, 'POST', `/patients/${pid}/invoices/${invoiceId}/payments`, { amountCents: 30001, method: 'card' });
    expect(over.statusCode).toBe(422);
    expect(over.json().code).toBe('OVERPAYMENT');

    const rest = await req(titular, 'POST', `/patients/${pid}/invoices/${invoiceId}/payments`, { amountCents: 30000, method: 'card' });
    expect(rest.statusCode).toBe(201);
    expect(rest.json()).toMatchObject({ status: 'paid', paidCents: 40000, dueCents: 0 });
    expect((await req(secretary, 'GET', `/billing/outstanding?doctorId=${doctorId}`)).json().data).toEqual([]);

    const again = await req(secretary, 'POST', `/patients/${pid}/invoices/${invoiceId}/payments`, { amountCents: 100, method: 'cash' });
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe('INVOICE_PAID');

    const day = (await cash(secretary)).json();
    expect(day.collected).toMatchObject({ totalCents: 40000, count: 2, byMethod: { cash: 10000, card: 30000 } });
  });

  it('rien payé maintenant : tout reste à payer', async () => {
    const res = await bill(titular, { appointmentId: await visit(), items: consultation() });
    expect(res.json()).toMatchObject({ status: 'issued', paidCents: 0, dueCents: 25000, payments: [], canVoid: true });
    expect((await cash(secretary)).json().billed).toEqual({ count: 1, totalCents: 25000, dueCents: 25000, free: 0 });
  });

  it('visite gratuite : montant nul avec un motif obligatoire ; réglée d’emblée', async () => {
    const appointmentId = await visit();
    const noReason = await bill(titular, { appointmentId, items: consultation(0) });
    expect(noReason.statusCode).toBe(400);

    const res = await bill(titular, { appointmentId, items: consultation(0), note: 'Contrôle après traitement' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ status: 'paid', totalCents: 0, dueCents: 0, isFree: true, note: 'Contrôle après traitement' });
    expect((await cash(secretary)).json().billed).toMatchObject({ count: 1, free: 1, totalCents: 0 });

    const pay = await bill(titular, { appointmentId: await visit(), items: consultation(0), note: 'Famille', payment: { amountCents: 100, method: 'cash' } });
    expect(pay.statusCode).toBe(400);
  });

  it('acte hors rendez-vous : pour le médecin indiqué', async () => {
    const res = await bill(titular, { doctorId, items: [{ label: 'Injection', quantity: 2, unitPriceCents: 5000 }], payment: { amountCents: 10000, method: 'cash' } });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ appointment: null, totalCents: 10000, status: 'paid', items: [{ label: 'Injection', quantity: 2, lineTotalCents: 10000 }] });
    expect((await bill(titular, { items: consultation() })).statusCode).toBe(400);
  });

  it('refusé : visite pas encore venue (422), déjà encaissée (409), d’un autre dossier (404)', async () => {
    const [slot] = await seedSlots(ctx.c.pool, doctorId, tomorrowAt10(), 1);
    const booked = await ctx.c.pool.query<{ id: string }>(
      `INSERT INTO appointments (doctor_id, patient_id, appointment_type_id, slot_id, starts_at, ends_at, source, idempotency_key)
       SELECT doctor_id, $1, $2, id, starts_at, ends_at, 'desk', gen_random_uuid() FROM slots WHERE id = $3 RETURNING id`,
      [pid, typeId, slot],
    );
    const notCome = await bill(titular, { appointmentId: booked.rows[0]!.id, items: consultation() });
    expect(notCome.statusCode).toBe(422);
    expect(notCome.json().code).toBe('VISIT_NOT_BILLABLE');

    const other = (await registerPatient(ctx.app, { firstName: 'Youssef', email: 'youssef@mail.ma' })).user.patientId!;
    expect((await bill(titular, { appointmentId: await visit(), items: consultation() }, other)).statusCode).toBe(404);

    // Encaissée à l'arrivée, avant la consultation : possible, une seule fois.
    const appointmentId = await visit(pid, false);
    expect((await bill(titular, { appointmentId, items: consultation() })).statusCode).toBe(201);
    const twice = await bill(titular, { appointmentId, items: consultation() });
    expect(twice.statusCode).toBe(409);
    expect(twice.json().code).toBe('VISIT_ALREADY_BILLED');

  });
});

describe('corriger sans effacer', () => {
  it('paiement mal saisi : annulé avec motif (barré, hors caisse) ; puis la note, refaite ensuite', async () => {
    const appointmentId = await visit();
    const inv = (await bill(titular, { appointmentId, items: consultation() })).json();
    const paid = await req(secretary, 'POST', `/patients/${pid}/invoices/${inv.id}/payments`, { amountCents: 25000, method: 'card' });
    const paymentId: string = paid.json().payments[0].id;

    const blocked = await req(titular, 'POST', `/patients/${pid}/invoices/${inv.id}/void`, { reason: 'Erreur de tarif' });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().code).toBe('INVOICE_HAS_PAYMENTS');

    const cancelled = await req(secretary, 'POST', `/patients/${pid}/invoices/${inv.id}/payments/${paymentId}/cancel`, { reason: 'Payé en espèces, pas par carte' });
    expect(cancelled.statusCode).toBe(200);
    // Revenir sur les actes (annuler la note) : le médecin seulement.
    expect(cancelled.json()).toMatchObject({ status: 'issued', paidCents: 0, dueCents: 25000, canVoid: false });
    const notHers = await req(secretary, 'POST', `/patients/${pid}/invoices/${inv.id}/void`, { reason: 'Mauvais tarif' });
    expect(notHers.statusCode).toBe(403);
    expect(notHers.json().code).toBe('ACTS_BY_DOCTOR');
    expect(cancelled.json().payments[0]).toMatchObject({ cancelled: { reason: 'Payé en espèces, pas par carte' }, canCancel: false });
    expect((await cash(secretary)).json().collected.totalCents).toBe(0);

    const voided = await req(titular, 'POST', `/patients/${pid}/invoices/${inv.id}/void`, { reason: 'Mauvais tarif' });
    expect(voided.json()).toMatchObject({ status: 'void', dueCents: 0, voided: { reason: 'Mauvais tarif' }, canVoid: false });
    expect((await req(secretary, 'POST', `/patients/${pid}/invoices/${inv.id}/payments`, { amountCents: 100, method: 'cash' })).statusCode).toBe(409);

    // La visite redevient à encaisser, et la bonne note se fait.
    expect((await cash(secretary)).json().toBill.map((v: { appointmentId: string }) => v.appointmentId)).toEqual([appointmentId]);
    expect((await bill(titular, { appointmentId, items: consultation(20000), payment: { amountCents: 20000, method: 'cash' } })).statusCode).toBe(201);

    const list = (await req(secretary, 'GET', `/patients/${pid}/invoices`)).json().data;
    expect(list.map((i: { status: string }) => i.status)).toEqual(['paid', 'void']);
  });

  it('annuler un paiement : celui qui l’a encaissé ou le médecin ; pas une autre secrétaire', async () => {
    const inv = (await bill(titular, { appointmentId: await visit(), items: consultation(), payment: { amountCents: 5000, method: 'cash' } })).json();
    const other = await staffSession(ctx, 'secretary');
    const url = `/patients/${pid}/invoices/${inv.id}/payments/${inv.payments[0].id}/cancel`;
    expect((await req(other, 'POST', url, { reason: 'Erreur' })).statusCode).toBe(403);
    expect((await req(titular, 'POST', url, { reason: 'Erreur' })).statusCode).toBe(200);
    expect((await req(titular, 'POST', url, { reason: 'Erreur' })).statusCode).toBe(409);
  });

  it('la base elle-même : note émise immuable, jamais supprimée ; paiement jamais supprimé ni modifié', async () => {
    const inv = (await bill(titular, { appointmentId: await visit(), items: consultation(), payment: { amountCents: 5000, method: 'cash' } })).json();
    const pool = ctx.c.pool;
    await expect(pool.query(`UPDATE invoices SET total_cents = 1 WHERE id = $1`, [inv.id])).rejects.toThrow(/immutable/);
    await expect(pool.query(`DELETE FROM invoices WHERE id = $1`, [inv.id])).rejects.toThrow(/never deleted/);
    await expect(pool.query(`DELETE FROM payments WHERE invoice_id = $1`, [inv.id])).rejects.toThrow(/never deleted/);
    await expect(pool.query(`UPDATE payments SET amount_cents = 1 WHERE invoice_id = $1`, [inv.id])).rejects.toThrow(/immutable/);
    await expect(pool.query(`UPDATE invoice_items SET unit_price_cents = 1 WHERE invoice_id = $1`, [inv.id])).rejects.toThrow(/cannot be modified/);
    // Le montant payé ne peut pas dépasser le total, même en écrivant directement.
    await expect(
      pool.query(`INSERT INTO payments (invoice_id, amount_cents, method) VALUES ($1, 25000, 'cash')`, [inv.id]),
    ).rejects.toThrow(/ck_invoices_paid/);
  });
});

describe('le médecin déclare, l’accueil encaisse', () => {
  it('le secrétariat ne déclare ni ne modifie un acte (403) ; il est prévenu aussitôt, le médecin non', async () => {
    const appointmentId = await visit();
    const refused = await bill(secretary, { appointmentId, items: consultation() });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().code).toBe('ACTS_BY_DOCTOR');

    const inv = (await bill(titular, { appointmentId, items: [...consultation(), { label: 'ECG', quantity: 1, unitPriceCents: 15000 }] })).json();
    const notes = (await req(secretary, 'GET', '/notifications')).json().data;
    expect(notes).toEqual([
      expect.objectContaining({
        kind: 'acts_declared',
        doctorId,
        appointmentId,
        patient: expect.objectContaining({ id: pid }),
        charge: { invoiceId: inv.id, acts: expect.arrayContaining(['Consultation', 'ECG']), totalCents: 40000 },
      }),
    ]);
    expect((await req(titular, 'GET', '/notifications')).json().data).toEqual([]);

    // L'accueil encaisse ce que le médecin a déclaré.
    const paid = await req(secretary, 'POST', `/patients/${pid}/invoices/${inv.id}/payments`, { amountCents: 40000, method: 'cash' });
    expect(paid.json()).toMatchObject({ status: 'paid', dueCents: 0 });
  });
});

describe('le patient est remercié de son règlement', () => {
  it('paiement partiel : merci et reste à régler ; puis le reste : tout est réglé (application et téléphone)', async () => {
    await req(patient, 'PUT', '/me/push-tokens', { token: 'ExponentPushToken[Amina-billing01]', platform: 'android' });
    const appointmentId = await visit();
    const inv = (await bill(titular, { appointmentId, items: consultation() })).json();
    ctx.push.sent.length = 0; // appel et fin de visite déjà notifiés
    expect((await req(patient, 'GET', '/notifications')).json().data).toEqual([]);

    expect((await req(secretary, 'POST', `/patients/${pid}/invoices/${inv.id}/payments`, { amountCents: 15000, method: 'cash' })).statusCode).toBe(201);
    expect((await req(secretary, 'POST', `/patients/${pid}/invoices/${inv.id}/payments`, { amountCents: inv.totalCents - 15000, method: 'card' })).statusCode).toBe(201);

    const notes = (await req(patient, 'GET', '/notifications')).json().data;
    expect(notes).toEqual([
      expect.objectContaining({ kind: 'payment_received', doctorId, charge: null, payment: { amountCents: inv.totalCents - 15000, remainingCents: 0 } }),
      expect.objectContaining({ kind: 'payment_received', payment: { amountCents: 15000, remainingCents: inv.totalCents - 15000 } }),
    ]);
    expect(ctx.push.sent.map((m) => m.title)).toEqual(['Merci pour votre règlement', 'Merci pour votre règlement']);
    expect(ctx.push.sent[0]!.body).toMatch(/a bien reçu 150,00\sMAD\. Il reste .+ à régler\. Merci/);
    expect(ctx.push.sent[1]!.body).toMatch(/Tout est réglé\. Merci/);
    expect(ctx.push.sent[0]!.data).toEqual({ type: 'payment_notice', patientId: pid });
    // L'accueil n'est pas notifié de ses propres encaissements.
    expect((await req(secretary, 'GET', '/notifications')).json().data.map((n: { kind: string }) => n.kind)).toEqual(['acts_declared']);
  });
});

describe('caisse de l’accueil : le dernier patient en haut, recherche', () => {
  it('restes à payer du plus récent au plus ancien ; recherche par nom ou n° de note ; notes du jour réglées visibles', async () => {
    const youssef = (await registerPatient(ctx.app, { firstName: 'Youssef', lastName: 'Tazi', email: 'youssef.tazi@mail.ma' })).user.patientId!;
    const first = (await bill(titular, { appointmentId: await visit(), items: consultation() })).json();
    const second = (await bill(titular, { appointmentId: await visit(youssef), items: consultation() }, youssef)).json();
    const third = (await bill(titular, { doctorId, items: [{ label: 'Acte', quantity: 1, unitPriceCents: 5000 }] })).json();
    // Le troisième est réglé : il quitte les restes, mais reste visible (réglé) dans les notes du jour.
    expect((await req(secretary, 'POST', `/patients/${pid}/invoices/${third.id}/payments`, { amountCents: 5000, method: 'cash' })).statusCode).toBe(201);

    const ids = async (query = '') =>
      (await req(secretary, 'GET', `/billing/outstanding?doctorId=${doctorId}${query}`)).json().data.map((i: { id: string }) => i.id);
    expect(await ids()).toEqual([second.id, first.id]);
    expect(await ids('&q=tazi')).toEqual([second.id]);
    expect(await ids('&q=YOUSSEF%20T')).toEqual([second.id]);
    expect(await ids(`&q=${encodeURIComponent(first.number)}`)).toEqual([first.id]);
    expect(await ids('&q=%25')).toEqual([]);

    // Pagination : toujours du plus récent au plus ancien.
    const page1 = (await req(secretary, 'GET', `/billing/outstanding?doctorId=${doctorId}&limit=1`)).json();
    expect(page1.data.map((i: { id: string }) => i.id)).toEqual([second.id]);
    const page2 = (await req(secretary, 'GET', `/billing/outstanding?doctorId=${doctorId}&limit=1&cursor=${page1.page.nextCursor}`)).json();
    expect(page2.data.map((i: { id: string }) => i.id)).toEqual([first.id]);

    const day = (await cash(secretary)).json();
    expect(day.invoices.map((i: { id: string; status: string }) => [i.id, i.status])).toEqual([
      [third.id, 'paid'],
      [second.id, 'issued'],
      [first.id, 'issued'],
    ]);
  });
});

describe('qui encaisse', () => {
  it('stagiaire, patient : 403 ; sans session : 401', async () => {
    const start = today();
    const created = await req(titular, 'POST', '/team/interns', {
      firstName: 'Yassine',
      lastName: 'Idrissi',
      email: 'stagiaire@cabinet.ma',
      password: PASSWORD,
      startsOn: start,
      endsOn: addDays(start, 30),
    });
    expect(created.statusCode).toBe(201);
    const intern = await login(ctx.app, 'stagiaire@cabinet.ma');
    const appointmentId = await visit();
    expect((await bill(intern, { appointmentId, items: consultation() })).statusCode).toBe(403);
    expect((await bill(patient, { appointmentId, items: consultation() })).statusCode).toBe(403);
    expect((await bill(null as unknown as Session, { appointmentId, items: consultation() })).statusCode).toBe(401);
    expect((await cash(intern)).statusCode).toBe(403);
    expect((await req(patient, 'GET', `/patients/${pid}/invoices`)).statusCode).toBe(403);
  });

  it('un médecin n’encaisse et ne voit que ses consultations ; le secrétariat, celles de tous', async () => {
    const otherDoctor = await seedDoctor(ctx.c.pool);
    const forbidden = await req(titular, 'GET', `/billing/day?doctorId=${otherDoctor}&date=${today()}`);
    expect(forbidden.statusCode).toBe(403);
    expect((await req(secretary, 'GET', `/billing/day?doctorId=${otherDoctor}&date=${today()}`)).statusCode).toBe(200);
    expect((await bill(titular, { doctorId: otherDoctor, items: consultation() })).statusCode).toBe(403);

    expect((await bill(titular, { doctorId, items: [{ label: 'Acte', quantity: 1, unitPriceCents: 2000 }] })).statusCode).toBe(201);
    expect((await req(secretary, 'GET', `/patients/${pid}/invoices`)).json().data.map((i: { totalCents: number }) => i.totalCents)).toEqual([2000]);
    expect((await req(secretary, 'GET', `/billing/outstanding?doctorId=${otherDoctor}`)).statusCode).toBe(200);
    expect((await req(titular, 'GET', `/billing/outstanding?doctorId=${otherDoctor}`)).statusCode).toBe(403);
  });
});
