import type { Readable } from 'node:stream';
import {
  DocumentDto,
  DocumentParams,
  DocumentUsageDto,
  ErrorResponse,
  IdParams,
  ListDocumentsQuery,
  page,
  UpdateDocumentRequest,
  UploadDocumentQuery,
} from '@cura/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { principalOf } from '../../http/auth-guard';
import type { DocumentsService } from './documents.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 422: ErrorResponse };
const tags = ['documents'];

/** « Analyse sang.pdf » → en-tête Content-Disposition sûr (ASCII de repli + nom UTF-8 encodé, RFC 6266). */
export function contentDisposition(fileName: string): string {
  const ascii = fileName.normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '_') || 'document';
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/**
 * Documents d'un dossier. Le fichier est envoyé brut dans le corps (Content-Type = son format),
 * ses informations dans la query string : pas de multipart, envoi direct depuis le téléphone.
 */
export const documentsRoutes =
  (service: DocumentsService): FastifyPluginAsyncZod =>
  async (app) => {
    // Corps des dépôts : flux transmis tel quel au service (taille et format contrôlés là-bas).
    // Le JSON (modification des informations) garde son analyseur habituel, plus précis.
    app.addContentTypeParser('*', (_req, payload, done) => done(null, payload));

    // Envoi refusé AVANT d'avoir lu le fichier (session absente, accès refusé, format…) : le reste du
    // corps est lu et jeté pour que le client reçoive la réponse (sinon il attendrait sans fin, ou la
    // connexion serait coupée en plein envoi). Volume borné par Nginx (31 Mo).
    app.addHook('onSend', async (req, reply) => {
      if (reply.statusCode >= 400 && !req.raw.readableEnded) req.raw.resume();
    });

    app.get('/patients/:id/documents', {
      onRequest: [app.authenticate],
      schema: { tags, summary: 'Documents du dossier (plus récents d’abord)', params: IdParams, querystring: ListDocumentsQuery, response: { 200: page(DocumentDto), ...errors } },
    }, async (req) => service.list(req.params.id, req.query, principalOf(req)));

    app.get('/patients/:id/documents/usage', {
      onRequest: [app.authenticate],
      schema: { tags, summary: 'Espace utilisé et limites', params: IdParams, response: { 200: DocumentUsageDto, ...errors } },
    }, async (req) => service.usage(req.params.id, principalOf(req)));

    app.post('/patients/:id/documents', {
      onRequest: [app.authenticate],
      schema: {
        tags,
        summary: 'Déposer un document (PDF, JPG, PNG)',
        description: 'Corps : le fichier brut, avec Content-Type application/pdf, image/jpeg ou image/png.',
        params: IdParams,
        querystring: UploadDocumentQuery,
        response: { 201: DocumentDto, 413: ErrorResponse, 415: ErrorResponse, ...errors },
      },
    }, async (req, reply) => {
      const length = req.headers['content-length'];
      const document = await service.upload(
        req.params.id,
        req.query,
        {
          declaredType: (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase(),
          declaredLength: length === undefined ? null : Number(length),
          body: req.body as Readable,
        },
        principalOf(req),
      );
      return reply.code(201).send(document);
    });

    app.get('/patients/:id/documents/:documentId/file', {
      onRequest: [app.authenticate],
      schema: { tags, summary: 'Télécharger le fichier', params: DocumentParams, response: { 200: z.unknown().describe('Le fichier (PDF, JPG ou PNG)'), ...errors } },
    }, async (req, reply) => {
      const { document, stream } = await service.open(req.params.id, req.params.documentId, principalOf(req));
      return reply
        .header('Content-Type', document.mimeType)
        .header('Content-Length', String(document.sizeBytes))
        .header('Content-Disposition', contentDisposition(document.fileName))
        // Données de santé : jamais en cache (en-tête « no-store » global de l'API) ; jamais interprété autrement que son format ; aucun script.
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .send(stream);
    });

    app.patch('/patients/:id/documents/:documentId', {
      onRequest: [app.authenticate],
      schema: { tags, summary: 'Modifier titre, catégorie ou date', params: DocumentParams, body: UpdateDocumentRequest, response: { 200: DocumentDto, ...errors } },
    }, async (req) => service.update(req.params.id, req.params.documentId, req.body, principalOf(req)));

    app.delete('/patients/:id/documents/:documentId', {
      onRequest: [app.authenticate],
      schema: { tags, summary: 'Supprimer un document', params: DocumentParams, response: { 204: z.null(), ...errors } },
    }, async (req, reply) => {
      await service.remove(req.params.id, req.params.documentId, principalOf(req));
      return reply.code(204).send(null);
    });
  };
