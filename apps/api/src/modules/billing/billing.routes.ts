import {
  AddPaymentRequest,
  CancelPaymentRequest,
  CashDayDto,
  CashDayQuery,
  CreateInvoiceRequest,
  ErrorResponse,
  IdParams,
  InvoiceDto,
  InvoiceParams,
  ListInvoicesQuery,
  OutstandingQuery,
  page,
  PaymentParams,
  STAFF_ROLES,
  VoidInvoiceRequest,
} from '@cura/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { principalOf } from '../../http/auth-guard';
import type { BillingService } from './billing.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 409: ErrorResponse, 422: ErrorResponse };
const tags = ['billing'];

/** Encaissement (secrétariat et médecin) ; périmètre de chaque médecin vérifié par le service. */
export const billingRoutes =
  (service: BillingService): FastifyPluginAsyncZod =>
  async (app) => {
    const staff = [app.authenticate, app.authorize(...STAFF_ROLES)];

    app.get('/billing/day', {
      onRequest: staff,
      schema: {
        tags,
        summary: 'Caisse du jour d’un médecin : encaissé (par moyen de paiement), visites à encaisser, paiements reçus',
        querystring: CashDayQuery,
        response: { 200: CashDayDto, ...errors },
      },
    }, async (req) => service.cashDay(req.query, principalOf(req)));

    app.get('/billing/outstanding', {
      onRequest: staff,
      schema: {
        tags,
        summary: 'Restes à payer d’un médecin, plus anciens d’abord',
        querystring: OutstandingQuery,
        response: { 200: page(InvoiceDto), ...errors },
      },
    }, async (req) => service.outstanding(req.query, principalOf(req)));

    app.get('/patients/:id/invoices', {
      onRequest: staff,
      schema: {
        tags,
        summary: 'Notes d’honoraires du dossier et leurs paiements, plus récentes d’abord',
        params: IdParams,
        querystring: ListInvoicesQuery,
        response: { 200: page(InvoiceDto), ...errors },
      },
    }, async (req) => service.listForPatient(req.params.id, req.query, principalOf(req)));

    app.post('/patients/:id/invoices', {
      onRequest: staff,
      schema: {
        tags,
        summary: 'Encaisser une visite (ou un acte) : payée en entier, en partie, plus tard, ou gratuite avec un motif',
        params: IdParams,
        body: CreateInvoiceRequest,
        response: { 201: InvoiceDto, ...errors },
      },
    }, async (req, reply) => reply.code(201).send(await service.create(req.params.id, req.body, principalOf(req))));

    app.post('/patients/:id/invoices/:invoiceId/payments', {
      onRequest: staff,
      schema: {
        tags,
        summary: 'Encaisser un paiement sur une note (reste à payer)',
        params: InvoiceParams,
        body: AddPaymentRequest,
        response: { 201: InvoiceDto, ...errors },
      },
    }, async (req, reply) => reply.code(201).send(await service.addPayment(req.params.id, req.params.invoiceId, req.body, principalOf(req))));

    app.post('/patients/:id/invoices/:invoiceId/payments/:paymentId/cancel', {
      onRequest: staff,
      schema: {
        tags,
        summary: 'Annuler un paiement mal saisi (motif obligatoire ; il reste visible, barré)',
        params: PaymentParams,
        body: CancelPaymentRequest,
        response: { 200: InvoiceDto, ...errors },
      },
    }, async (req) => service.cancelPayment(req.params.id, req.params.invoiceId, req.params.paymentId, req.body, principalOf(req)));

    app.post('/patients/:id/invoices/:invoiceId/void', {
      onRequest: staff,
      schema: {
        tags,
        summary: 'Annuler une note sans paiement actif (motif obligatoire)',
        params: InvoiceParams,
        body: VoidInvoiceRequest,
        response: { 200: InvoiceDto, ...errors },
      },
    }, async (req) => service.voidInvoice(req.params.id, req.params.invoiceId, req.body, principalOf(req)));
  };
