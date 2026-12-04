import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  DoctorParams,
  DoctorProfileDto,
  ErrorResponse,
  ListAvailableSlotsQuery,
  ListPublicDoctorsQuery,
  PublicDoctorPage,
  ListPublicServicesQuery,
  PublicServicePage,
  SlotPage,
} from '@cura/shared';
import type { PublicService } from './public.service';

const errors = { 400: ErrorResponse, 404: ErrorResponse, 429: ErrorResponse };

/** Routes SANS authentification, limitées en débit par IP. */
export const publicRoutes =
  (service: PublicService, ratePerMinute: number, profile: (doctorId: string) => Promise<DoctorProfileDto>): FastifyPluginAsyncZod =>
  async (app) => {
    const config = { rateLimit: { max: ratePerMinute, timeWindow: '1 minute' } };

    app.get('/public/doctors', {
      config,
      schema: { tags: ['public'], summary: 'Médecins du cabinet (sans compte)', security: [], querystring: ListPublicDoctorsQuery, response: { 200: PublicDoctorPage, ...errors } },
    }, async (req) => service.doctors(req.query));

    app.get('/public/doctors/:doctorId/profile', {
      config,
      schema: {
        tags: ['public'],
        summary: 'Profil du médecin et adresse du cabinet (sans compte)',
        security: [],
        params: DoctorParams,
        response: { 200: DoctorProfileDto, ...errors },
      },
    }, async (req) => profile(req.params.doctorId));

    app.get('/public/doctors/:doctorId/services', {
      config,
      schema: {
        tags: ['public'],
        summary: 'Soins réservables en ligne et leurs prix (sans compte), paginé',
        security: [],
        params: DoctorParams,
        querystring: ListPublicServicesQuery,
        response: { 200: PublicServicePage, ...errors },
      },
    }, async (req) => service.services(req.params.doctorId, req.query));

    app.get('/public/doctors/:doctorId/slots', {
      config,
      schema: {
        tags: ['public'],
        summary: 'Créneaux libres (sans compte) · un compte est demandé seulement pour réserver',
        security: [],
        params: DoctorParams,
        querystring: ListAvailableSlotsQuery,
        response: { 200: SlotPage, ...errors },
      },
    }, async (req) => service.slots(req.params.doctorId, req.query));
  };
