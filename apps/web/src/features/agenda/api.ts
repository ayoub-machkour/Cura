import type { AgendaEntryDto, AppointmentDto, BookAppointmentRequest, DoctorDto, SlotDto, SlotUnavailableResponse } from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api/client';
import { fetchAllPages } from '@/lib/api/paginate';
import { useApi } from '@/lib/api/provider';
import { addDays, startOfLocalDay } from '@/lib/format';
import { keys } from '@/lib/query-keys';

/** Bornes UTC d'une journée locale du cabinet. */
export function dayBounds(date: string, tz: string) {
  return { from: startOfLocalDay(date, tz).toISOString(), to: startOfLocalDay(addDays(date, 1), tz).toISOString() };
}

export type AgendaItem = { kind: 'appointment'; at: string; appointment: AgendaEntryDto } | { kind: 'free'; at: string; slot: SlotDto };

/** Créneaux libres et rendez-vous d'une journée, fusionnés et triés par heure. */
export function mergeAgenda(appointments: AgendaEntryDto[], slots: SlotDto[]): AgendaItem[] {
  return [
    ...appointments.map((a) => ({ kind: 'appointment' as const, at: a.startsAt, appointment: a })),
    ...slots.map((s) => ({ kind: 'free' as const, at: s.startsAt, slot: s })),
  ].sort((a, b) => a.at.localeCompare(b.at) || (a.kind === b.kind ? 0 : a.kind === 'appointment' ? -1 : 1));
}

export function useDayAgenda(doctor: DoctorDto, date: string) {
  const api = useApi();
  const { from, to } = dayBounds(date, doctor.timezone);
  const appointments = useQuery({
    queryKey: keys.agenda(doctor.id, from, to),
    queryFn: ({ signal }) => fetchAllPages<AgendaEntryDto>(api, '/appointments', { doctorId: doctor.id, from, to }, signal),
  });
  const slots = useQuery({
    queryKey: keys.slots(doctor.id, from, to),
    queryFn: ({ signal }) => fetchAllPages<SlotDto>(api, `/doctors/${doctor.id}/slots`, { from, to }, signal),
  });
  return { appointments, slots };
}

/** Le créneau a été pris entre-temps : l'API propose directement d'autres créneaux. */
export function slotConflict(error: unknown): SlotUnavailableResponse | null {
  if (error instanceof ApiError && error.code === 'SLOT_UNAVAILABLE') return error.body as SlotUnavailableResponse;
  return null;
}

export function useBookAppointment(doctorId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: BookAppointmentRequest) => api.post<AppointmentDto>('/appointments', body),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.doctor(doctorId) }),
  });
}
