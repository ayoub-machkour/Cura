/**
 * Encaissement : une note d'honoraires par visite (ou par acte hors rendez-vous), réglée en une
 * fois, en plusieurs fois, ou gratuite (montant nul, motif obligatoire). Un paiement ne se
 * supprime pas : il s'annule avec un motif ; une note sans paiement actif s'annule de même.
 */
import { z } from "zod";
import { PAYMENT_METHODS } from "../constraints";
import {
  IsoDate,
  IsoDateTime,
  PaginationQuery,
  PriceCents,
  safeText,
  Uuid,
} from "../primitives";

export const PaymentMethod = z.enum(PAYMENT_METHODS);
export type PaymentMethod = z.infer<typeof PaymentMethod>;

const reason = z
  .string({ error: "Obligatoire" })
  .pipe(safeText(300))
  .pipe(z.string().min(3, "Indiquez le motif (3 caractères au moins)."));

export const InvoiceItemInput = z.object({
  label: z
    .string({ error: "Obligatoire" })
    .pipe(safeText(200))
    .pipe(z.string().min(1, "Obligatoire")),
  quantity: z.number().int().min(1).max(100).default(1),
  unitPriceCents: PriceCents,
  /** Soin du catalogue (code de l'acte) ; absent pour un acte saisi librement. */
  appointmentTypeId: Uuid.optional(),
});
export type InvoiceItemInput = z.infer<typeof InvoiceItemInput>;

export const PaymentInput = z.object({
  amountCents: z
    .number({ error: "Montant obligatoire" })
    .int()
    .min(1, "Montant supérieur à zéro")
    .max(100_000_000),
  method: PaymentMethod,
});
export type PaymentInput = z.infer<typeof PaymentInput>;

export const invoiceTotal = (
  items: { quantity?: number; unitPriceCents: number }[],
) => items.reduce((sum, i) => sum + (i.quantity ?? 1) * i.unitPriceCents, 0);

export const CreateInvoiceRequest = z
  .object({
    /** Visite encaissée ; sans elle, `doctorId` dit pour quel médecin. */
    appointmentId: Uuid.optional(),
    doctorId: Uuid.optional(),
    items: z.array(InvoiceItemInput).min(1, "Au moins une ligne").max(20),
    note: safeText(300).optional(),
    /** Ce que le patient règle maintenant (rien : tout reste à payer). */
    payment: PaymentInput.optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.appointmentId && !v.doctorId) {
      ctx.addIssue({
        code: "custom",
        path: ["doctorId"],
        message: "Médecin obligatoire",
      });
    }
    const total = invoiceTotal(v.items);
    if (total === 0 && !v.note) {
      ctx.addIssue({
        code: "custom",
        path: ["note"],
        message:
          "Visite gratuite : indiquez pourquoi (contrôle, famille, confrère…).",
      });
    }
    if (v.payment && v.payment.amountCents > total) {
      ctx.addIssue({
        code: "custom",
        path: ["payment", "amountCents"],
        message: "Le montant reçu dépasse le total.",
      });
    }
  });
export type CreateInvoiceRequest = z.infer<typeof CreateInvoiceRequest>;

export const AddPaymentRequest = PaymentInput;
export type AddPaymentRequest = PaymentInput;
export const CancelPaymentRequest = z.object({ reason });
export type CancelPaymentRequest = z.infer<typeof CancelPaymentRequest>;
export const VoidInvoiceRequest = z.object({ reason });
export type VoidInvoiceRequest = z.infer<typeof VoidInvoiceRequest>;

export const InvoiceParams = z.object({ id: Uuid, invoiceId: Uuid });
export const PaymentParams = z.object({
  id: Uuid,
  invoiceId: Uuid,
  paymentId: Uuid,
});
export const ListInvoicesQuery = PaginationQuery;
export type ListInvoicesQuery = z.infer<typeof ListInvoicesQuery>;

const PersonRef = z.object({
  id: Uuid,
  firstName: z.string(),
  lastName: z.string(),
});

export const PaymentDto = z.object({
  id: Uuid,
  amountCents: z.number().int(),
  method: z.enum([...PAYMENT_METHODS, "insurance"]),
  paidAt: IsoDateTime,
  receivedBy: z.string().nullable(),
  cancelled: z
    .object({ at: IsoDateTime, reason: z.string(), by: z.string().nullable() })
    .nullable(),
  /** Celui qui l'a encaissé, ou le médecin titulaire de la note. */
  canCancel: z.boolean(),
});
export type PaymentDto = z.infer<typeof PaymentDto>;

export const InvoiceStatus = z.enum([
  "issued",
  "partially_paid",
  "paid",
  "void",
]);
export type InvoiceStatus = z.infer<typeof InvoiceStatus>;

export const InvoiceDto = z.object({
  id: Uuid,
  number: z.string(),
  patient: PersonRef,
  doctor: z.object({ id: Uuid, name: z.string() }),
  appointment: z.object({ id: Uuid, startsAt: IsoDateTime }).nullable(),
  status: InvoiceStatus,
  currency: z.string(),
  totalCents: z.number().int(),
  paidCents: z.number().int(),
  /** Reste à payer (0 pour une note annulée). */
  dueCents: z.number().int(),
  isFree: z.boolean(),
  note: z.string().nullable(),
  issuedAt: IsoDateTime,
  createdBy: z.string().nullable(),
  items: z.array(
    z.object({
      label: z.string(),
      quantity: z.number().int(),
      unitPriceCents: z.number().int(),
      lineTotalCents: z.number().int(),
    }),
  ),
  payments: z.array(PaymentDto),
  voided: z.object({ at: IsoDateTime, reason: z.string() }).nullable(),
  canVoid: z.boolean(),
});
export type InvoiceDto = z.infer<typeof InvoiceDto>;

export const CashDayQuery = z.object({ doctorId: Uuid, date: IsoDate });
export type CashDayQuery = z.infer<typeof CashDayQuery>;
export const OutstandingQuery = PaginationQuery.extend({
  doctorId: Uuid,
  /** Recherche : nom du patient (dans les deux ordres) ou numéro de note. */
  q: z.string().trim().max(80).optional(),
});
export type OutstandingQuery = z.infer<typeof OutstandingQuery>;

/** Visite du jour pas encore encaissée (patient arrivé, en consultation ou vu). */
export const VisitToBillDto = z.object({
  appointmentId: Uuid,
  patient: PersonRef,
  startsAt: IsoDateTime,
  status: z.enum(["checked_in", "in_consultation", "completed"]),
  appointmentTypeId: Uuid,
  typeLabel: z.string(),
  priceCents: z.number().int(),
});
export type VisitToBillDto = z.infer<typeof VisitToBillDto>;

export const CashPaymentDto = PaymentDto.extend({
  invoiceId: Uuid,
  invoiceNumber: z.string(),
  patient: PersonRef,
});
export type CashPaymentDto = z.infer<typeof CashPaymentDto>;

export const CashDayDto = z.object({
  doctorId: Uuid,
  date: IsoDate,
  timezone: z.string(),
  currency: z.string(),
  /** Argent reçu ce jour (paiements non annulés), y compris des restes d'anciennes visites. */
  collected: z.object({
    totalCents: z.number().int(),
    count: z.number().int(),
    byMethod: z.record(PaymentMethod, z.number().int()),
  }),
  /** Notes émises ce jour (hors annulées) : total, reste à payer, visites gratuites. */
  billed: z.object({
    count: z.number().int(),
    totalCents: z.number().int(),
    dueCents: z.number().int(),
    free: z.number().int(),
  }),
  toBill: z.array(VisitToBillDto),
  payments: z.array(CashPaymentDto),
  /** Notes émises ce jour, la plus récente d'abord (réglées, à encaisser, gratuites, annulées). */
  invoices: z.array(InvoiceDto),
});
export type CashDayDto = z.infer<typeof CashDayDto>;
