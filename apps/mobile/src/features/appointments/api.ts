import type {
  AppointmentDto,
  Page,
  RescheduleAppointmentRequest,
  PatientDto,
  QueuePositionDto,
  UpdateMyProfileRequest,
  PublicServiceDto,
} from '@cura/shared';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { bookingKeys, useDoctors, useFamily } from '@/features/booking/api';
import { useMyAppointmentEvents } from '@/lib/realtime';
import { useApi, useUser } from '@/lib/session';
import { useT } from '@/i18n';

export type Scope = 'upcoming' | 'past';

export const appointmentKeys = {
  list: (scope: Scope) => ['me', 'appointments', scope] as const,
  queue: (id: string) => ['me', 'appointments', id, 'queue'] as const,
  me: ['me', 'patient'] as const,
};

/** Mes rendez-vous et ceux de mes proches, mis à jour en direct quand le cabinet agit. */
export function useMyAppointments(scope: Scope) {
  const api = useApi();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: appointmentKeys.list(scope),
    queryFn: async () => (await api.get<Page<AppointmentDto>>('/appointments/me', { scope, limit: 50 })).data,
  });
  const refresh = useCallback(() => void qc.invalidateQueries({ queryKey: bookingKeys.myAppointments }), [qc]);
  useMyAppointmentEvents(refresh);
  return query;
}

/** Place dans la file d'attente le jour J (rafraîchie en direct et toutes les 30 s). */
export function useQueuePosition(appointmentId: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: appointmentKeys.queue(appointmentId ?? ''),
    enabled: appointmentId !== undefined,
    queryFn: () => api.get<QueuePositionDto>(`/appointments/${appointmentId}/queue-position`),
    refetchInterval: 30_000,
  });
}

export function useAppointmentAction() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, version }: { id: string; action: 'confirm' | 'cancel'; version: number }) =>
      action === 'confirm'
        ? api.post<AppointmentDto>(`/appointments/${id}/confirm`, { expectedVersion: version })
        : api.post<AppointmentDto>(`/appointments/${id}/cancel`, {}),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: bookingKeys.myAppointments });
      void qc.invalidateQueries({ queryKey: ['slots'] });
    },
  });
}

/** Déplacer mon rendez-vous : le nouveau créneau est pris et l'ancien libéré ensemble (même médecin, même soin). */
export function useReschedule() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: RescheduleAppointmentRequest }) =>
      api.post<AppointmentDto>(`/appointments/${id}/reschedule`, body),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: bookingKeys.myAppointments });
      void qc.invalidateQueries({ queryKey: ['slots'] });
    },
  });
}

/** Mon dossier (nom, date de naissance, téléphone, email, CIN). */
export function useMyRecord() {
  const api = useApi();
  return useQuery({ queryKey: appointmentKeys.me, queryFn: () => api.get<PatientDto>('/patients/me') });
}

export function useUpdateMyRecord() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateMyProfileRequest) => api.patch<PatientDto>('/patients/me', body),
    onSuccess: (patient) => qc.setQueryData(appointmentKeys.me, patient),
  });
}

/**
 * De quoi afficher un rendez-vous : nom du médecin, fuseau, libellé du soin, et pour qui
 * (moi ou un proche). Les données viennent des listes déjà en cache.
 */
export function useAppointmentLabels(appointments: readonly AppointmentDto[]) {
  const api = useApi();
  const t = useT();
  const user = useUser();
  const doctors = useDoctors().data ?? [];
  const family = useFamily().data ?? [];
  const doctorIds = [...new Set(appointments.map((a) => a.doctorId))];
  const services = useQueries({
    queries: doctorIds.map((doctorId) => ({
      queryKey: bookingKeys.services(doctorId),
      queryFn: async () => (await api.get<Page<PublicServiceDto>>(`/public/doctors/${doctorId}/services`, { limit: 100 })).data,
      staleTime: 5 * 60_000,
    })),
  });
  const serviceById = new Map(services.flatMap((q) => q.data ?? []).map((s) => [s.id, s]));
  const doctorById = new Map(doctors.map((d) => [d.id, d]));
  const relativeById = new Map(family.map((m) => [m.patient.id, m.patient.firstName]));
  return (a: AppointmentDto) => {
    const doctor = doctorById.get(a.doctorId);
    return {
      doctor: doctor ? t.common.doctor(doctor.lastName) : t.common.yourDoctor,
      timezone: doctor?.timezone ?? 'UTC',
      service: serviceById.get(a.appointmentTypeId)?.label ?? t.common.appointment,
      /** null pour soi-même, sinon le prénom du proche. */
      forWhom: a.patientId === user.patientId ? null : (relativeById.get(a.patientId) ?? t.common.aRelative),
    };
  };
}
