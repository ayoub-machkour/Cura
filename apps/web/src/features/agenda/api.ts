import type {
  AgendaEntryDto,
  AppointmentDto,
  BookAppointmentRequest,
  RescheduleAppointmentRequest,
  DoctorDto,
  SlotDto,
  SlotUnavailableResponse,
} from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api/client';
import { fetchAllPages } from '@/lib/api/paginate';
import { useApi } from '@/lib/api/provider';
import { addDays, localDate, startOfLocalDay } from '@cura/shared';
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

/** Lundi de la semaine qui contient `date` (AAAA-MM-JJ). */
export function weekStart(date: string): string {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay(); // 0 = dimanche
  return addDays(date, -((weekday + 6) % 7));
}

/** Les `days` jours qui commencent à `fromDate`. */
export const daysFrom = (fromDate: string, days: number) => Array.from({ length: days }, (_, i) => addDays(fromDate, i));

/** Éléments regroupés par jour local du cabinet, dans l'ordre chronologique. */
export function byDay<T extends { startsAt: string }>(items: readonly T[], tz: string): Map<string, T[]> {
  const days = new Map<string, T[]>();
  for (const item of [...items].sort((a, b) => a.startsAt.localeCompare(b.startsAt))) {
    const day = localDate(new Date(item.startsAt), tz);
    days.set(day, [...(days.get(day) ?? []), item]);
  }
  return days;
}

/**
 * L'API rend aussi au cabinet le créneau EN COURS resté libre (place pour un patient sans RDV) ;
 * il ne se réserve plus : seule la file d'attente le montre.
 */
const notStarted = (slots: SlotDto[]) => slots.filter((s) => new Date(s.startsAt) > new Date());

/** Créneaux libres de `days` jours à partir de `fromDate` (sans les rendez-vous). */
export function useFreeSlots(doctor: DoctorDto, fromDate: string, days: number, opts: { includeCurrent?: boolean } = {}) {
  const api = useApi();
  const from = dayBounds(fromDate, doctor.timezone).from;
  const to = dayBounds(addDays(fromDate, days - 1), doctor.timezone).to;
  return useQuery({
    queryKey: keys.slots(doctor.id, from, to),
    queryFn: ({ signal }) => fetchAllPages<SlotDto>(api, `/doctors/${doctor.id}/slots`, { from, to }, signal),
    select: opts.includeCurrent ? undefined : notStarted,
  });
}

export function useDayAgenda(doctor: DoctorDto, date: string) {
  return useRangeAgenda(doctor, date, 1);
}

/** Rendez-vous et créneaux libres de `days` jours locaux consécutifs (jour, semaine). */
export function useRangeAgenda(doctor: DoctorDto, fromDate: string, days: number) {
  const api = useApi();
  const from = dayBounds(fromDate, doctor.timezone).from;
  const to = dayBounds(addDays(fromDate, days - 1), doctor.timezone).to;
  const appointments = useQuery({
    queryKey: keys.agenda(doctor.id, from, to),
    queryFn: ({ signal }) => fetchAllPages<AgendaEntryDto>(api, '/appointments', { doctorId: doctor.id, from, to }, signal),
  });
  const slots = useQuery({
    queryKey: keys.slots(doctor.id, from, to),
    queryFn: ({ signal }) => fetchAllPages<SlotDto>(api, `/doctors/${doctor.id}/slots`, { from, to }, signal),
    select: notStarted,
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

/** Déplacer un rendez-vous vers un autre créneau du même médecin (ancien libéré dans la même transaction). */
export function useRescheduleAppointment(doctorId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: RescheduleAppointmentRequest }) =>
      api.post<AppointmentDto>(`/appointments/${id}/reschedule`, body),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.doctor(doctorId) }),
  });
}
