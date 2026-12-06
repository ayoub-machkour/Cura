import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  CreateDoctorRequest,
  DoctorDto,
  DoctorPage,
  DoctorProfileDto,
  ErrorResponse,
  IdParams,
  ListDoctorsQuery,
  LocationFromLinkRequest,
  LocationFromLinkResponse,
  UpdateDoctorProfileRequest,
} from '@cura/shared';
import { principalOf } from '../../http/auth-guard';
import type { MapsLinkResolver } from '../../infra/maps-link';
import type { DoctorsService } from './doctors.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 409: ErrorResponse };

export const doctorsRoutes =
  (service: DoctorsService, mapsLinks: MapsLinkResolver): FastifyPluginAsyncZod =>
  async (app) => {
    app.get('/doctors', {
      onRequest: [app.authenticate],
      schema: { tags: ['doctors'], summary: 'Médecins actifs (paginé)', querystring: ListDoctorsQuery, response: { 200: DoctorPage, ...errors } },
    }, async (req) => service.list(req.query));

    app.get('/doctors/:id', {
      onRequest: [app.authenticate],
      schema: { tags: ['doctors'], summary: 'Détail d’un médecin', params: IdParams, response: { 200: DoctorDto, ...errors } },
    }, async (req) => service.get(req.params.id));

    app.put('/doctors/:id/profile', {
      onRequest: [app.authenticate, app.authorize('doctor', 'admin')],
      schema: {
        tags: ['doctors'],
        summary: 'Profil public du médecin et de son cabinet (le médecin titulaire ou l’admin)',
        params: IdParams,
        body: UpdateDoctorProfileRequest,
        response: { 200: DoctorProfileDto, ...errors },
      },
    }, async (req) => service.updateProfile(req.params.id, req.body, principalOf(req)));

    // Lien court Google Maps (bouton Partager) : l'API suit ses redirections pour y lire la position.
    app.post('/doctors/location-from-link', {
      onRequest: [app.authenticate, app.authorize('doctor', 'admin')],
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: {
        tags: ['doctors'],
        summary: 'Position du cabinet lue dans un lien Google Maps (lien court compris)',
        body: LocationFromLinkRequest,
        response: { 200: LocationFromLinkResponse, ...errors },
      },
    }, async (req) => ({ location: await mapsLinks.resolve(req.body.url) }));

    app.post('/doctors', {
      onRequest: [app.authenticate, app.authorize('admin')],
      schema: { tags: ['doctors'], summary: 'Créer un médecin (admin)', body: CreateDoctorRequest, response: { 201: DoctorDto, ...errors } },
    }, async (req, reply) => reply.code(201).send(await service.create(req.body, principalOf(req).sub)));
  };
