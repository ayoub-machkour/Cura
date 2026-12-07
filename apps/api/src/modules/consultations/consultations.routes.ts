import {
  ConsultationDto,
  ConsultationParams,
  CreateConsultationRequest,
  ErrorResponse,
  IdParams,
  ListConsultationsQuery,
  page,
  UpdateConsultationRequest,
  VisitRecordDto,
} from '@cura/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { principalOf } from '../../http/auth-guard';
import type { ConsultationsService } from './consultations.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 409: ErrorResponse, 422: ErrorResponse };
const tags = ['consultations'];

/** Suivi des consultations du dossier ; périmètre et rôle vérifiés par le service. */
export const consultationsRoutes =
  (service: ConsultationsService): FastifyPluginAsyncZod =>
  async (app) => {
    app.get('/patients/:id/consultations', {
      onRequest: [app.authenticate],
      schema: {
        tags,
        summary: 'Suivi des consultations (plus récentes d’abord) : étapes de la visite, compte rendu, documents',
        params: IdParams,
        querystring: ListConsultationsQuery,
        response: { 200: page(VisitRecordDto), ...errors },
      },
    }, async (req) => service.timeline(req.params.id, req.query, principalOf(req)));

    app.post('/patients/:id/consultations', {
      onRequest: [app.authenticate],
      schema: {
        tags,
        summary: 'Écrire le compte rendu d’une consultation (médecin)',
        params: IdParams,
        body: CreateConsultationRequest,
        response: { 201: ConsultationDto, ...errors },
      },
    }, async (req, reply) => reply.code(201).send(await service.create(req.params.id, req.body, principalOf(req))));

    app.put('/patients/:id/consultations/:consultationId', {
      onRequest: [app.authenticate],
      schema: {
        tags,
        summary: 'Corriger un compte rendu (son auteur seulement, correction tracée)',
        params: ConsultationParams,
        body: UpdateConsultationRequest,
        response: { 200: ConsultationDto, ...errors },
      },
    }, async (req) => service.update(req.params.id, req.params.consultationId, req.body, principalOf(req)));
  };
