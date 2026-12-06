import {
  type AppointmentDto,
  type CreatePatientRequest,
  type AppAccessDto,
  type InvitationResponse,
  LIMITS,
  type LinkGuardianRequest,
  type Page,
  type PatientDto,
  type RecordFamilyDto,
  type UpdatePatientRequest,
} from '@cura/shared';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useApi } from '@/lib/api/provider';
import { keys } from '@/lib/query-keys';

/** Valeur stabilisée après `delay` ms sans frappe (évite une requête par caractère). */
export function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

/** La recherche n'est envoyée qu'à partir de la longueur minimale acceptée par l'API. */
export const searchable = (q: string) => q.trim().length >= LIMITS.searchQuery.min;

/** Liste paginée (curseur) des patients, filtrée par la recherche. */
export function usePatientList(search: string) {
  const api = useApi();
  const q = searchable(search) ? search.trim() : '';
  return useInfiniteQuery({
    queryKey: keys.patients(q),
    queryFn: ({ pageParam, signal }) => api.get<Page<PatientDto>>('/patients', { q, cursor: pageParam, limit: 20 }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
}

/** Recherche rapide (sélecteur) : quelques résultats, uniquement quand la saisie est exploitable. */
export function usePatientSearch(search: string) {
  const api = useApi();
  const q = search.trim();
  return useQuery({
    queryKey: [...keys.patients(q), 'picker'],
    queryFn: ({ signal }) => api.get<Page<PatientDto>>('/patients', { q, limit: 8 }, signal),
    enabled: searchable(q),
    placeholderData: keepPreviousData,
  });
}

export function usePatient(id: string) {
  const api = useApi();
  return useQuery({ queryKey: keys.patient(id), queryFn: ({ signal }) => api.get<PatientDto>(`/patients/${id}`, undefined, signal) });
}

export function useCreatePatient() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreatePatientRequest) => api.post<PatientDto>('/patients', body),
    onSuccess: (patient) => {
      qc.setQueryData(keys.patient(patient.id), patient);
      void qc.invalidateQueries({ queryKey: ['patients', 'list'] });
    },
  });
}

export function useUpdatePatient(id: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdatePatientRequest) => api.patch<PatientDto>(`/patients/${id}`, body),
    onSuccess: (patient) => {
      qc.setQueryData(keys.patient(id), patient);
      void qc.invalidateQueries({ queryKey: ['patients', 'list'] });
    },
  });
}

export const fullName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`;

/** Visites d'un dossier (à venir / passées), paginées. */
export function usePatientAppointments(id: string, scope: 'upcoming' | 'past') {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: keys.patientAppointments(id, scope),
    queryFn: ({ pageParam, signal }) =>
      api.get<Page<AppointmentDto>>(`/patients/${id}/appointments`, { scope, cursor: pageParam, limit: 20 }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
}

/** Code d'activation de l'application (affiché une seule fois : il n'est stocké que haché). */
export function useCreateInvitation(id: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<InvitationResponse>(`/patients/${id}/invitations`),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.appAccess(id) }),
  });
}

/** Qui accède au dossier depuis l'application, et grâce à quel code (généré par qui). */
export function useAppAccess(id: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.appAccess(id),
    queryFn: ({ signal }) => api.get<AppAccessDto>(`/patients/${id}/app-access`, undefined, signal),
  });
}

/** Retirer l'accès d'un compte (médecin, administrateur). */
export function useRevokeAppAccess(id: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => api.delete<void>(`/patients/${id}/app-access/${userId}`),
    onSuccess: () =>
      Promise.all([qc.invalidateQueries({ queryKey: keys.appAccess(id) }), qc.invalidateQueries({ queryKey: keys.patientFamily(id) })]),
  });
}

/** Bloquer un compte de l'application qui abuse (médecin, administrateur). */
export function useBlockAppAccount(id: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, ...body }: { userId: string; reason: string; deleteDocuments: boolean }) =>
      api.post<{ deletedDocuments: number }>(`/patients/${id}/app-access/${userId}/block`, body),
    onSuccess: () =>
      Promise.all([qc.invalidateQueries({ queryKey: keys.appAccess(id) }), qc.invalidateQueries({ queryKey: ['documents'] })]),
  });
}

export function useUnblockAppAccount(id: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => api.post<void>(`/patients/${id}/app-access/${userId}/unblock`),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.appAccess(id) }),
  });
}

/** Liens famille du dossier : comptes qui le gèrent, proches que ce patient gère. */
export function usePatientFamily(id: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.patientFamily(id),
    queryFn: ({ signal }) => api.get<RecordFamilyDto>(`/patients/${id}/family`, undefined, signal),
  });
}

/** Un rattachement apparaît sur deux fiches (le proche et le titulaire) : toutes les listes famille sont rafraîchies. */
function useRefreshFamilies() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'patients' && q.queryKey[3] === 'family' });
}

/** Rattacher ce dossier au compte famille d'un proche (identité vérifiée au guichet). */
export function useLinkGuardian(id: string) {
  const api = useApi();
  const refresh = useRefreshFamilies();
  return useMutation({ mutationFn: (body: LinkGuardianRequest) => api.post<void>(`/patients/${id}/guardians`, body), onSuccess: refresh });
}

export function useUnlinkGuardian(id: string) {
  const api = useApi();
  const refresh = useRefreshFamilies();
  return useMutation({ mutationFn: (userId: string) => api.delete<void>(`/patients/${id}/guardians/${userId}`), onSuccess: refresh });
}
