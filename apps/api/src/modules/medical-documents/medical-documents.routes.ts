import {
  CancelMedicalDocumentRequest,
  CreateMedicalDocumentRequest,
  DocumentVerificationDto,
  ErrorResponse,
  IdParams,
  LetterheadDto,
  LetterheadImageParams,
  ListMedicalDocumentsQuery,
  MedicalDocumentDto,
  MedicalDocumentParams,
  page,
  UpdateLetterheadRequest,
  VerificationCodeParams,
} from '@cura/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { principalOf } from '../../http/auth-guard';
import { LETTERHEAD_IMAGE_MAX_BYTES, type MedicalDocumentsService } from './medical-documents.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 409: ErrorResponse, 422: ErrorResponse };

/** Ordonnances, arrêts, certificats, lettres ; papier à en-tête du médecin. Droits vérifiés par le service. */
export const medicalDocumentsRoutes =
  (service: MedicalDocumentsService): FastifyPluginAsyncZod =>
  async (app) => {
    // Images du papier à en-tête : envoyées brutes, lues en mémoire (512 Ko au plus).
    app.addContentTypeParser(['image/png', 'image/jpeg'], { parseAs: 'buffer', bodyLimit: LETTERHEAD_IMAGE_MAX_BYTES + 1024 }, (_req, body, done) =>
      done(null, body),
    );

    // Sans compte : le QR code imprimé mène ici. Débit bas par IP (on ne devine pas un code en essayant).
    app.get('/public/medical-documents/:code', {
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: {
        tags: ['public'],
        summary: 'Vérifier un document imprimé (authentique ou annulé), sans son contenu médical',
        security: [],
        params: VerificationCodeParams,
        response: { 200: DocumentVerificationDto, 400: ErrorResponse, 404: ErrorResponse, 429: ErrorResponse },
      },
    }, async (req) => service.verify(req.params.code));

    app.get('/patients/:id/medical-documents', {
      onRequest: [app.authenticate],
      schema: {
        tags: ['medical-documents'],
        summary: 'Ordonnances, arrêts, certificats et lettres du dossier (plus récents d’abord)',
        params: IdParams,
        querystring: ListMedicalDocumentsQuery,
        response: { 200: page(MedicalDocumentDto), ...errors },
      },
    }, async (req) => service.list(req.params.id, req.query, principalOf(req)));

    app.post('/patients/:id/medical-documents', {
      onRequest: [app.authenticate],
      schema: {
        tags: ['medical-documents'],
        summary: 'Rédiger une ordonnance, un arrêt de travail, un certificat ou une lettre (médecin)',
        params: IdParams,
        body: CreateMedicalDocumentRequest,
        response: { 201: MedicalDocumentDto, ...errors },
      },
    }, async (req, reply) => reply.code(201).send(await service.create(req.params.id, req.body, principalOf(req))));

    app.post('/patients/:id/medical-documents/:documentId/cancel', {
      onRequest: [app.authenticate],
      schema: {
        tags: ['medical-documents'],
        summary: 'Annuler un document (son auteur, avec un motif) : il reste visible, barré',
        params: MedicalDocumentParams,
        body: CancelMedicalDocumentRequest,
        response: { 200: MedicalDocumentDto, ...errors },
      },
    }, async (req) => service.cancel(req.params.id, req.params.documentId, req.body, principalOf(req)));

    app.get('/doctors/:id/letterhead', {
      onRequest: [app.authenticate],
      schema: { tags: ['medical-documents'], summary: 'Papier à en-tête du médecin', params: IdParams, response: { 200: LetterheadDto, ...errors } },
    }, async (req) => service.letterhead(req.params.id));

    app.put('/doctors/:id/letterhead', {
      onRequest: [app.authenticate],
      schema: {
        tags: ['medical-documents'],
        summary: 'Régler son papier à en-tête (médecin titulaire)',
        params: IdParams,
        body: UpdateLetterheadRequest,
        response: { 200: LetterheadDto, ...errors },
      },
    }, async (req) => service.updateLetterhead(req.params.id, req.body, principalOf(req)));

    app.put('/doctors/:id/letterhead/:image', {
      onRequest: [app.authenticate],
      schema: {
        tags: ['medical-documents'],
        summary: 'Envoyer le logo, le cachet ou la signature (PNG ou JPG brut, 512 Ko au plus)',
        params: LetterheadImageParams,
        response: { 200: LetterheadDto, 413: ErrorResponse, 415: ErrorResponse, ...errors },
      },
    }, async (req) => {
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      return service.saveImage(req.params.id, req.params.image, body, principalOf(req));
    });

    app.delete('/doctors/:id/letterhead/:image', {
      onRequest: [app.authenticate],
      schema: { tags: ['medical-documents'], summary: 'Retirer le logo, le cachet ou la signature', params: LetterheadImageParams, response: { 200: LetterheadDto, ...errors } },
    }, async (req) => service.removeImage(req.params.id, req.params.image, principalOf(req)));

    app.get('/doctors/:id/letterhead/:image', {
      onRequest: [app.authenticate],
      schema: {
        tags: ['medical-documents'],
        summary: 'Image du papier à en-tête (logo : tout compte ; cachet et signature : le médecin seulement)',
        params: LetterheadImageParams,
        response: { 200: z.unknown().describe('Image PNG ou JPG'), ...errors },
      },
    }, async (req, reply) => {
      const { data, mime } = await service.readImage(req.params.id, req.params.image, principalOf(req));
      return reply
        .header('Content-Type', mime)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .send(data);
    });
  };
