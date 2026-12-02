/**
 * Consultation SANS compte : un patient (même éloigné) découvre les médecins, leurs soins,
 * les prix et les créneaux libres avant de s'inscrire. Aucune donnée personnelle exposée.
 */
import { z } from 'zod';
import { page, PaginationQuery, Uuid } from '../primitives';

export const PublicDoctorDto = z.object({
  id: Uuid,
  firstName: z.string(),
  lastName: z.string(),
  specialty: z.string(),
  /** Fuseau du cabinet : les heures des créneaux s'affichent dans ce fuseau, quel que soit le réglage du téléphone. */
  timezone: z.string(),
});
export type PublicDoctorDto = z.infer<typeof PublicDoctorDto>;
export const PublicDoctorPage = page(PublicDoctorDto);
export const ListPublicDoctorsQuery = PaginationQuery;

export const PublicServiceDto = z.object({
  id: Uuid,
  label: z.string(),
  durationMinutes: z.number().int(),
  /** Prix indicatif en centimes. */
  priceCents: z.number().int(),
});
export type PublicServiceDto = z.infer<typeof PublicServiceDto>;
export const PublicServicePage = page(PublicServiceDto);
export const ListPublicServicesQuery = PaginationQuery;
