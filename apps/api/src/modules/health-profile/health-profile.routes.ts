import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  CreateMeasurementRequest,
  ErrorResponse,
  HealthEntryDto,
  HealthEntryParams,
  HealthEntryRequest,
  HealthProfileDto,
  IdParams,
  Lifestyle,
  LifestyleDto,
  MeasurementDto,
  MeasurementParams,
} from '@cura/shared';
import { z } from 'zod';
import { principalOf } from '../../http/auth-guard';
import type { HealthProfileService } from './health-profile.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 422: ErrorResponse };
const tags = ['health-profile'];

/** Profil santé d'un dossier. Médecin et patient (son dossier et ceux de ses proches) ; périmètre vérifié par le service. */
export const healthProfileRoutes =
  (service: HealthProfileService): FastifyPluginAsyncZod =>
  async (app) => {
    app.get('/patients/:id/health', {
      onRequest: [app.authenticate],
      schema: { tags, summary: 'Profil santé complet', params: IdParams, response: { 200: HealthProfileDto, ...errors } },
    }, async (req) => service.get(req.params.id, principalOf(req)));

    app.post('/patients/:id/health/entries', {
      onRequest: [app.authenticate],
      schema: { tags, summary: 'Ajouter un élément (antécédent, traitement, allergie…)', params: IdParams, body: HealthEntryRequest, response: { 201: HealthEntryDto, ...errors } },
    }, async (req, reply) => reply.code(201).send(await service.addEntry(req.params.id, req.body, principalOf(req))));

    app.put('/patients/:id/health/entries/:entryId', {
      onRequest: [app.authenticate],
      schema: { tags, summary: 'Modifier un élément', params: HealthEntryParams, body: HealthEntryRequest, response: { 200: HealthEntryDto, ...errors } },
    }, async (req) => service.updateEntry(req.params.id, req.params.entryId, req.body, principalOf(req)));

    app.delete('/patients/:id/health/entries/:entryId', {
      onRequest: [app.authenticate],
      schema: { tags, summary: 'Supprimer un élément', params: HealthEntryParams, response: { 204: z.null(), ...errors } },
    }, async (req, reply) => {
      await service.removeEntry(req.params.id, req.params.entryId, principalOf(req));
      return reply.code(204).send(null);
    });

    app.put('/patients/:id/health/lifestyle', {
      onRequest: [app.authenticate],
      schema: { tags, summary: 'Habitudes de vie (tabac, alcool, activité physique)', params: IdParams, body: Lifestyle, response: { 200: LifestyleDto, ...errors } },
    }, async (req) => service.updateLifestyle(req.params.id, req.body, principalOf(req)));

    app.post('/patients/:id/health/measurements', {
      onRequest: [app.authenticate],
      schema: { tags, summary: 'Ajouter une mesure (taille, poids)', params: IdParams, body: CreateMeasurementRequest, response: { 201: MeasurementDto, ...errors } },
    }, async (req, reply) => reply.code(201).send(await service.addMeasurement(req.params.id, req.body, principalOf(req))));

    app.delete('/patients/:id/health/measurements/:measurementId', {
      onRequest: [app.authenticate],
      schema: { tags, summary: 'Supprimer une mesure', params: MeasurementParams, response: { 204: z.null(), ...errors } },
    }, async (req, reply) => {
      await service.removeMeasurement(req.params.id, req.params.measurementId, principalOf(req));
      return reply.code(204).send(null);
    });
  };
