import type {
  DoctorProfileDto,
  AppointmentDto,
  AvailabilityEvent,
  BookAppointmentRequest,
  FamilyMemberDto,
  Page,
  PublicDoctorDto,
  PublicServiceDto,
  SlotDto,
  SlotHoldResponse,
  SlotUnavailableResponse,
} from '@cura/shared';
import { addDays, localDate, startOfLocalDay } from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { type ApiClient, ApiError, type Query } from '@/lib/api';
import { useAvailability } from '@/lib/realtime';
import { useApi } from '@/lib/session';

/** Nombre de jours proposés dans le calendrier : environ deux mois, pour réserver le mois prochain. */
export const BOOKING_DAYS = 62;

/** Lit toutes les pages d'une liste bornée, avec un plafond de sécurité. */
async function fetchAll<T>(api: ApiClient, path: string, query: Query = {}, maxPages = 40): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const res = await api.get<Page<T>>(path, { ...query, limit: 100, cursor });
    items.push(...res.data);
    if (!res.page.hasMore || !res.page.nextCursor) break;
    cursor = res.page.nextCursor;
  }
  return items;
}

export const bookingKeys = {
  doctors: ['public', 'doctors'] as const,
  services: (doctorId: string) => ['public', 'doctors', doctorId, 'services'] as const,
  slots: (doctorId: string, serviceId: string) => ['slots', doctorId, serviceId] as const,
  family: ['me', 'family'] as const,
  myAppointments: ['me', 'appointments'] as const,
};

export function useDoctors() {
  const api = useApi();
  return useQuery({
    queryKey: bookingKeys.doctors,
    queryFn: () => fetchAll<PublicDoctorDto>(api, '/public/doctors'),
    staleTime: 5 * 60_000,
  });
}

export function useDoctor(doctorId: string) {
  const doctors = useDoctors();
  return { ...doctors, data: doctors.data?.find((d) => d.id === doctorId) };
}

/** Profil public du médecin et adresse du cabinet (rarement modifié). */
export function useDoctorProfile(doctorId: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: ['public', 'doctors', doctorId, 'profile'] as const,
    queryFn: () => api.get<DoctorProfileDto>(`/public/doctors/${doctorId}/profile`),
    enabled: Boolean(doctorId),
    staleTime: 10 * 60_000,
  });
}

export function useServices(doctorId: string) {
  const api = useApi();
  return useQuery({
    queryKey: bookingKeys.services(doctorId),
    queryFn: () => fetchAll<PublicServiceDto>(api, `/public/doctors/${doctorId}/services`),
    staleTime: 5 * 60_000,
  });
}

/**
 * Créneaux libres des prochaines semaines pour ce soin, tenus à jour EN DIRECT :
 * un créneau pris par un autre patient disparaît aussitôt, un créneau libéré réapparaît.
 */
export function useLiveSlots(doctor: PublicDoctorDto | undefined, serviceId: string) {
  const api = useApi();
  const qc = useQueryClient();
  const key = bookingKeys.slots(doctor?.id ?? '', serviceId);
  const query = useQuery({
    queryKey: key,
    enabled: doctor !== undefined,
    queryFn: () => {
      const today = localDate(new Date(), doctor!.timezone);
      return fetchAll<SlotDto>(api, `/doctors/${doctor!.id}/slots`, {
        from: new Date().toISOString(),
        to: startOfLocalDay(addDays(today, BOOKING_DAYS), doctor!.timezone).toISOString(),
        appointmentTypeId: serviceId,
      });
    },
    // Filet de sécurité si le temps réel est coupé.
    refetchInterval: 60_000,
  });
  const onChange = useCallback(
    (event: AvailabilityEvent) => {
      // Pris : retiré tout de suite (avant même le rechargement). Dans tous les cas : liste rechargée.
      if (!event.available) qc.setQueryData<SlotDto[]>(key, (slots) => slots?.filter((s) => s.id !== event.slotId));
      void qc.invalidateQueries({ queryKey: key });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- la clé dépend des identifiants ci-dessous
    [qc, doctor?.id, serviceId],
  );
  useAvailability(doctor?.id, onChange);
  return query;
}

export function useFamily() {
  const api = useApi();
  return useQuery({ queryKey: bookingKeys.family, queryFn: async () => (await api.get<{ data: FamilyMemberDto[] }>('/me/family')).data });
}

/** Pré-réservation : le créneau est gardé quelques minutes pour ce patient pendant qu'il confirme. */
export function useHoldSlot() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ slotId, serviceId }: { slotId: string; serviceId: string }) =>
      api.post<SlotHoldResponse>(`/slots/${slotId}/hold`, { appointmentTypeId: serviceId }),
    // Créneau refusé (pris, ou retiré par de nouveaux horaires) : la liste affichée est périmée.
    onError: () => void qc.invalidateQueries({ queryKey: ['slots'] }),
  });
}

export function useBook() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: BookAppointmentRequest) => api.post<AppointmentDto>('/appointments', body),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['slots'] });
      void qc.invalidateQueries({ queryKey: bookingKeys.myAppointments });
    },
  });
}

/** Le créneau a été pris entre-temps : l'API propose directement d'autres créneaux. */
export function slotConflict(error: unknown): SlotUnavailableResponse | null {
  return error instanceof ApiError && error.code === 'SLOT_UNAVAILABLE' ? (error.body as SlotUnavailableResponse) : null;
}
