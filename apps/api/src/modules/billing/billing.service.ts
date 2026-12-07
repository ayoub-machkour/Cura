/**
 * Encaissement d'un cabinet : une note d'honoraires par visite (ou par acte hors rendez-vous).
 *
 *  - Qui : le secrétariat (tous les médecins du cabinet) et le médecin (ses propres notes,
 *    remplaçant compris pour l'agenda qu'il tient). Ni le stagiaire, ni le patient.
 *  - Réglée en une fois, en plusieurs fois (reste à payer suivi), ou gratuite (montant nul,
 *    motif obligatoire : contrôle, famille, confrère…).
 *  - Rien ne s'efface : un paiement mal saisi s'annule avec un motif (par celui qui l'a encaissé
 *    ou par le médecin), une note sans paiement actif s'annule de même. La base le garantit aussi.
 *  - Les journaux ne contiennent ni nom ni montant détaillé du patient : identifiants seulement.
 */
import {
  BILLING_CURRENCY,
  type AddPaymentRequest,
  type CancelPaymentRequest,
  type CashDayDto,
  type CashDayQuery,
  type CreateInvoiceRequest,
  type InvoiceDto,
  type ListInvoicesQuery,
  localDate,
  type OutstandingQuery,
  type Page,
  PAYMENT_METHODS,
  type PaymentDto,
  type PaymentMethod,
  type VoidInvoiceRequest,
} from '@cura/shared';
import type { Clock } from '../../common/clock';
import { BusinessRuleError, ConflictError, ForbiddenError, NotFoundError } from '../../common/errors';
import { decodeCursor, encodeCursor, TimeIdCursor } from '../../common/pagination';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { Db, TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { ActivityRepository } from '../activity/activity.repository';
import type { CareNotice, CareNotices } from '../notifications/care-notices';
import type { NotificationsRepository } from '../notifications/notifications.repository';
import type { BillingRepository, InvoiceItemRecord, InvoiceRecord, PaymentRecord } from './billing.repository';

interface Deps {
  tx: TransactionManager;
  repo: BillingRepository;
  activity: ActivityRepository;
  clock: Clock;
  logger: AppLogger;
  notifications: NotificationsRepository;
  /** Le patient est remercié de chaque règlement (et voit ce qu'il reste à régler). */
  notices: CareNotices;
}

/** Code d'acte d'une ligne saisie librement (hors catalogue). */
const FREE_LINE_CODE = 'AUTRE';
const BILLABLE = new Set(['checked_in', 'in_consultation', 'completed']);

const paymentDto = (p: PaymentRecord, inv: { doctorId: string }, principal: AuthPrincipal): PaymentDto => ({
  id: p.id,
  amountCents: p.amountCents,
  method: p.method,
  paidAt: p.paidAt.toISOString(),
  receivedBy: p.receivedBy,
  cancelled: p.cancelledAt ? { at: p.cancelledAt.toISOString(), reason: p.cancelReason ?? '', by: p.cancelledBy } : null,
  canCancel: p.cancelledAt === null && (p.receivedById === principal.sub || isDoctorOf(principal, inv.doctorId)),
});

/** Le médecin de cette note (ou son remplaçant, qui tient son agenda). */
const isDoctorOf = (principal: AuthPrincipal, doctorId: string) => principal.role === 'doctor' && principal.did === doctorId;

export class BillingService {
  constructor(private readonly deps: Deps) {}

  // --- Accès -------------------------------------------------------------------------------

  /** Secrétariat : tous les médecins ; médecin : son agenda seulement. */
  private assertDoctorScope(principal: AuthPrincipal, doctorId: string): void {
    if (principal.role === 'secretary') return;
    if (principal.role === 'doctor') {
      if (principal.did === doctorId) return;
      throw new ForbiddenError('Vous ne pouvez encaisser que vos propres consultations.');
    }
    throw new ForbiddenError('L’encaissement est réservé au secrétariat et au médecin.');
  }

  private assertStaff(principal: AuthPrincipal): void {
    if (principal.role !== 'secretary' && principal.role !== 'doctor') {
      throw new ForbiddenError('L’encaissement est réservé au secrétariat et au médecin.');
    }
  }

  private async patientOrThrow(patientId: string, principal: AuthPrincipal): Promise<void> {
    this.assertStaff(principal);
    if (!(await this.deps.repo.patientExists(patientId))) throw new NotFoundError('Patient');
  }

  // --- Lecture -----------------------------------------------------------------------------

  private async toDtos(rows: InvoiceRecord[], principal: AuthPrincipal, db?: Parameters<BillingRepository['items']>[1]): Promise<InvoiceDto[]> {
    const ids = rows.map((r) => r.id);
    const [items, payments] = await Promise.all([this.deps.repo.items(ids, db), this.deps.repo.payments(ids, db)]);
    const itemsOf = groupBy(items, (i) => i.invoiceId);
    const paymentsOf = groupBy(payments, (p) => p.invoiceId);
    return rows.map((r) => this.toDto(r, itemsOf.get(r.id) ?? [], paymentsOf.get(r.id) ?? [], principal));
  }

  private toDto(r: InvoiceRecord, items: InvoiceItemRecord[], payments: PaymentRecord[], principal: AuthPrincipal): InvoiceDto {
    const status = r.status === 'draft' ? 'issued' : r.status;
    return {
      id: r.id,
      number: r.number,
      patient: { id: r.patientId, firstName: r.patientFirstName, lastName: r.patientLastName },
      doctor: { id: r.doctorId, name: r.doctorName },
      appointment: r.appointmentId && r.appointmentStartsAt ? { id: r.appointmentId, startsAt: r.appointmentStartsAt.toISOString() } : null,
      status,
      currency: r.currency,
      totalCents: r.totalCents,
      paidCents: r.paidCents,
      dueCents: status === 'void' ? 0 : r.totalCents - r.paidCents,
      isFree: r.totalCents === 0,
      note: r.note,
      issuedAt: r.issuedAt.toISOString(),
      createdBy: r.createdBy,
      items: items.map((i) => ({ label: i.label, quantity: i.quantity, unitPriceCents: i.unitPriceCents, lineTotalCents: i.lineTotalCents })),
      payments: payments.map((p) => paymentDto(p, r, principal)),
      voided: r.voidedAt ? { at: r.voidedAt.toISOString(), reason: r.voidReason ?? '' } : null,
      // Annuler une note, c'est revenir sur les actes : le médecin de la note seulement.
      canVoid: status !== 'void' && r.paidCents === 0 && isDoctorOf(principal, r.doctorId),
    };
  }

  /** Le dépôt renvoie `limit + 1` lignes : la dernière dit s'il y a une page suivante. */
  private async page(rows: InvoiceRecord[], limit: number, principal: AuthPrincipal): Promise<Page<InvoiceDto>> {
    const pageRows = rows.slice(0, limit);
    const last = pageRows.at(-1);
    const hasMore = rows.length > limit;
    return {
      data: await this.toDtos(pageRows, principal),
      page: { limit, hasMore, nextCursor: hasMore && last ? encodeCursor([last.issuedAt.toISOString(), last.id]) : null },
    };
  }

  async listForPatient(patientId: string, query: ListInvoicesQuery, principal: AuthPrincipal): Promise<Page<InvoiceDto>> {
    await this.patientOrThrow(patientId, principal);
    const after = decodeCursor(query.cursor, TimeIdCursor);
    const rows = await this.deps.repo.listForPatient(patientId, {
      // Un médecin ne voit que ses notes ; le secrétariat, celles de tout le cabinet.
      doctorId: principal.role === 'doctor' ? principal.did : null,
      limit: query.limit,
      after: after && { issuedAt: after[0], id: after[1] },
    });
    return this.page(rows, query.limit, principal);
  }

  async outstanding(query: OutstandingQuery, principal: AuthPrincipal): Promise<Page<InvoiceDto>> {
    this.assertDoctorScope(principal, query.doctorId);
    const after = decodeCursor(query.cursor, TimeIdCursor);
    const rows = await this.deps.repo.outstanding(query.doctorId, {
      limit: query.limit,
      after: after && { issuedAt: after[0], id: after[1] },
      search: query.q || undefined,
    });
    return this.page(rows, query.limit, principal);
  }

  async cashDay(query: CashDayQuery, principal: AuthPrincipal): Promise<CashDayDto> {
    this.assertDoctorScope(principal, query.doctorId);
    const doctor = await this.deps.repo.doctor(query.doctorId);
    if (!doctor) throw new NotFoundError('Médecin');
    const [toBill, payments, billed, invoices] = await Promise.all([
      this.deps.repo.toBill(query.doctorId, query.date),
      this.deps.repo.paymentsOfDay(query.doctorId, query.date),
      this.deps.repo.billedOfDay(query.doctorId, query.date),
      this.deps.repo.invoicesOfDay(query.doctorId, query.date),
    ]);
    const byMethod = Object.fromEntries(PAYMENT_METHODS.map((m) => [m, 0])) as Record<PaymentMethod, number>;
    let totalCents = 0;
    let count = 0;
    for (const p of payments) {
      if (p.cancelledAt) continue;
      totalCents += p.amountCents;
      count += 1;
      if (p.method !== 'insurance') byMethod[p.method] += p.amountCents;
    }
    return {
      doctorId: query.doctorId,
      date: query.date,
      timezone: doctor.timezone,
      currency: BILLING_CURRENCY,
      collected: { totalCents, count, byMethod },
      billed,
      toBill: toBill.map((v) => ({
        appointmentId: v.appointmentId,
        patient: { id: v.patientId, firstName: v.patientFirstName, lastName: v.patientLastName },
        startsAt: v.startsAt.toISOString(),
        status: v.status,
        appointmentTypeId: v.appointmentTypeId,
        typeLabel: v.typeLabel,
        priceCents: v.priceCents,
      })),
      payments: payments.map((p) => ({
        ...paymentDto(p, { doctorId: p.invoiceDoctorId }, principal),
        invoiceId: p.invoiceId,
        invoiceNumber: p.invoiceNumber,
        patient: { id: p.patientId, firstName: p.patientFirstName, lastName: p.patientLastName },
      })),
      invoices: await this.toDtos(invoices, principal),
    };
  }

  // --- Écriture ----------------------------------------------------------------------------

  /**
   * Le MÉDECIN déclare les actes réalisés et leur tarif (ou la gratuité, avec son motif) ; l'accueil
   * est prévenu aussitôt et encaisse, sans pouvoir ajouter ni modifier un acte.
   */
  async create(patientId: string, input: CreateInvoiceRequest, principal: AuthPrincipal): Promise<InvoiceDto> {
    await this.patientOrThrow(patientId, principal);
    if (principal.role !== 'doctor') {
      throw new ForbiddenError('Le médecin indique les actes réalisés et leur tarif ; le secrétariat encaisse.', 'ACTS_BY_DOCTOR');
    }
    const { tx, repo, clock } = this.deps;
    const now = clock.now();

    let thanks: CareNotice | null = null;
    const saved = await tx.run(async (db) => {
      let doctorId: string;
      let appointmentId: string | null = null;
      if (input.appointmentId) {
        const appt = await repo.lockAppointment(input.appointmentId, db);
        if (!appt || appt.patientId !== patientId) throw new NotFoundError('Rendez-vous');
        this.assertDoctorScope(principal, appt.doctorId);
        if (!BILLABLE.has(appt.status)) {
          throw new BusinessRuleError('VISIT_NOT_BILLABLE', 'Seule une visite où le patient est venu s’encaisse (arrivé, en consultation ou vu).');
        }
        if (await repo.activeInvoiceFor(input.appointmentId, db)) {
          throw new ConflictError('VISIT_ALREADY_BILLED', 'Cette visite est déjà encaissée : ajoutez un paiement à sa note.');
        }
        doctorId = appt.doctorId;
        appointmentId = input.appointmentId;
      } else {
        doctorId = input.doctorId!;
        this.assertDoctorScope(principal, doctorId);
      }
      const doctor = await repo.doctor(doctorId, db);
      if (!doctor) throw new NotFoundError('Médecin');

      const careIds = [...new Set(input.items.flatMap((i) => (i.appointmentTypeId ? [i.appointmentTypeId] : [])))];
      const codes = await repo.careCodes(careIds, db);
      if (codes.size !== careIds.length) throw new NotFoundError('Soin');

      const number = await repo.nextNumber(Number(localDate(now, doctor.timezone).slice(0, 4)), db);
      const id = await repo.insertInvoice(
        {
          patientId,
          doctorId,
          appointmentId,
          currency: BILLING_CURRENCY,
          number,
          note: input.note ?? null,
          createdBy: principal.sub,
          issuedAt: now,
          items: input.items.map((i) => ({
            actCode: i.appointmentTypeId ? codes.get(i.appointmentTypeId)! : FREE_LINE_CODE,
            label: i.label,
            quantity: i.quantity,
            unitPriceCents: i.unitPriceCents,
          })),
        },
        db,
      );
      await this.deps.activity.record(principal, 'invoice.issued', { patientId, subjectId: id }, db);
      // L'accueil est prévenu : actes à encaisser (ou visite gratuite).
      const sourceEventId = await this.deps.notifications.insertNoticeEvent(
        { audience: 'cabinet', kind: 'acts_declared', patientId, doctorId, actorId: principal.sub },
        db,
      );
      await this.deps.notifications.insert(
        {
          audience: 'cabinet',
          kind: 'acts_declared',
          doctorId,
          patientId,
          appointmentId,
          appointmentTypeId: null,
          startsAt: null,
          invoiceId: id,
          sourceEventId,
        },
        db,
      );
      if (input.payment) {
        const paymentId = await repo.insertPayment({ invoiceId: id, ...input.payment, paidAt: now, receivedBy: principal.sub }, db);
        await this.deps.activity.record(principal, 'payment.received', { patientId, subjectId: id }, db);
        const row = (await repo.findInvoice(patientId, id, db))!;
        thanks = await this.thank(row, paymentId, input.payment.amountCents, db);
      }
      const row = (await repo.findInvoice(patientId, id, db))!;
      return (await this.toDtos([row], principal, db))[0]!;
    });
    this.log('invoice.issued', saved, principal);
    if (thanks) await this.deps.notices.push(thanks);
    return saved;
  }

  async addPayment(patientId: string, invoiceId: string, input: AddPaymentRequest, principal: AuthPrincipal): Promise<InvoiceDto> {
    await this.patientOrThrow(patientId, principal);
    let thanks: CareNotice | null = null;
    const saved = await this.deps.tx.run(async (db) => {
      const inv = await this.deps.repo.findInvoice(patientId, invoiceId, db, true);
      if (!inv) throw new NotFoundError('Note d’honoraires');
      this.assertDoctorScope(principal, inv.doctorId);
      if (inv.status === 'void') throw new ConflictError('INVOICE_VOID', 'Cette note est annulée.');
      const due = inv.totalCents - inv.paidCents;
      if (due <= 0) throw new ConflictError('INVOICE_PAID', 'Cette note est déjà entièrement payée.');
      if (input.amountCents > due) throw new BusinessRuleError('OVERPAYMENT', 'Le montant reçu dépasse le reste à payer.');
      const paymentId = await this.deps.repo.insertPayment({ invoiceId, ...input, paidAt: this.deps.clock.now(), receivedBy: principal.sub }, db);
      await this.deps.activity.record(principal, 'payment.received', { patientId, subjectId: invoiceId }, db);
      thanks = await this.thank({ ...inv, paidCents: inv.paidCents + input.amountCents }, paymentId, input.amountCents, db);
      return this.reload(patientId, invoiceId, principal, db);
    });
    this.log('payment.received', saved, principal);
    if (thanks) await this.deps.notices.push(thanks);
    return saved;
  }

  async cancelPayment(
    patientId: string,
    invoiceId: string,
    paymentId: string,
    input: CancelPaymentRequest,
    principal: AuthPrincipal,
  ): Promise<InvoiceDto> {
    await this.patientOrThrow(patientId, principal);
    const saved = await this.deps.tx.run(async (db) => {
      const inv = await this.deps.repo.findInvoice(patientId, invoiceId, db, true);
      if (!inv) throw new NotFoundError('Note d’honoraires');
      this.assertDoctorScope(principal, inv.doctorId);
      const payment = await this.deps.repo.findPayment(invoiceId, paymentId, db);
      if (!payment) throw new NotFoundError('Paiement');
      if (payment.cancelledAt) throw new ConflictError('PAYMENT_ALREADY_CANCELLED', 'Ce paiement est déjà annulé.');
      if (payment.receivedById !== principal.sub && !isDoctorOf(principal, inv.doctorId)) {
        throw new ForbiddenError('Seuls la personne qui a encaissé ce paiement et le médecin peuvent l’annuler.');
      }
      await this.deps.repo.cancelPayment(paymentId, input.reason, principal.sub, this.deps.clock.now(), db);
      await this.deps.activity.record(principal, 'payment.cancelled', { patientId, subjectId: invoiceId }, db);
      return this.reload(patientId, invoiceId, principal, db);
    });
    this.log('payment.cancelled', saved, principal);
    return saved;
  }

  async voidInvoice(patientId: string, invoiceId: string, input: VoidInvoiceRequest, principal: AuthPrincipal): Promise<InvoiceDto> {
    await this.patientOrThrow(patientId, principal);
    const saved = await this.deps.tx.run(async (db) => {
      const inv = await this.deps.repo.findInvoice(patientId, invoiceId, db, true);
      if (!inv) throw new NotFoundError('Note d’honoraires');
      if (!isDoctorOf(principal, inv.doctorId)) {
        throw new ForbiddenError('Seul le médecin revient sur les actes qu’il a déclarés (annuler la note).', 'ACTS_BY_DOCTOR');
      }
      if (inv.status === 'void') throw new ConflictError('INVOICE_VOID', 'Cette note est déjà annulée.');
      if (inv.paidCents > 0) {
        throw new ConflictError('INVOICE_HAS_PAYMENTS', 'Annulez d’abord les paiements de cette note, puis la note.');
      }
      await this.deps.repo.voidInvoice(invoiceId, input.reason, principal.sub, this.deps.clock.now(), db);
      await this.deps.activity.record(principal, 'invoice.voided', { patientId, subjectId: invoiceId }, db);
      return this.reload(patientId, invoiceId, principal, db);
    });
    this.log('invoice.voided', saved, principal);
    return saved;
  }

  /** Merci au patient (et reste à régler), enregistré avec le paiement ; envoyé au téléphone après. */
  private async thank(
    inv: { id: string; patientId: string; doctorId: string; totalCents: number; paidCents: number },
    paymentId: string,
    amountCents: number,
    db: Db,
  ): Promise<CareNotice> {
    const notice: CareNotice = {
      kind: 'payment_received',
      patientId: inv.patientId,
      doctorId: inv.doctorId,
      invoiceId: inv.id,
      paymentId,
      amountCents,
      remainingCents: Math.max(0, inv.totalCents - inv.paidCents),
    };
    await this.deps.notices.record(notice, db);
    return notice;
  }

  private async reload(patientId: string, invoiceId: string, principal: AuthPrincipal, db: Parameters<BillingRepository['items']>[1]) {
    const row = (await this.deps.repo.findInvoice(patientId, invoiceId, db))!;
    return (await this.toDtos([row], principal, db))[0]!;
  }

  private log(event: string, inv: InvoiceDto, principal: AuthPrincipal): void {
    this.deps.logger.info({ event, invoiceId: inv.id, doctorId: inv.doctor.id, status: inv.status, actorId: principal.sub }, event);
  }
}

function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  }
  return map;
}
