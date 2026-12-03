import type {
  CreateMeasurementRequest,
  HealthEntryDto,
  HealthEntryRequest,
  HealthProfileDto,
  Lifestyle,
  LifestyleDto,
  MeasurementDto,
} from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/lib/session';

/** Profil santé d'une personne gérée par le compte (soi-même ou un proche). */
export const healthKeys = {
  all: ['me', 'health'] as const,
  profile: (patientId: string) => ['me', 'health', patientId] as const,
};

export function useHealthProfile(patientId: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: healthKeys.profile(patientId ?? ''),
    enabled: Boolean(patientId),
    queryFn: () => api.get<HealthProfileDto>(`/patients/${patientId}/health`),
    // Données de santé : pas gardées en mémoire après avoir quitté l'écran.
    gcTime: 0,
  });
}

/** Toutes les écritures rechargent le profil : il est relu d'un seul appel. */
function useHealthMutation<TVars, TResult>(patientId: string, request: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: () => qc.invalidateQueries({ queryKey: healthKeys.profile(patientId) }),
  });
}

export function useSaveEntry(patientId: string, entryId: string | undefined) {
  const api = useApi();
  const base = `/patients/${patientId}/health/entries`;
  return useHealthMutation(patientId, (body: HealthEntryRequest) =>
    entryId ? api.put<HealthEntryDto>(`${base}/${entryId}`, body) : api.post<HealthEntryDto>(base, body),
  );
}

export function useRemoveEntry(patientId: string) {
  const api = useApi();
  return useHealthMutation(patientId, (entryId: string) => api.delete<void>(`/patients/${patientId}/health/entries/${entryId}`));
}

export function useSaveLifestyle(patientId: string) {
  const api = useApi();
  return useHealthMutation(patientId, (body: Lifestyle) => api.put<LifestyleDto>(`/patients/${patientId}/health/lifestyle`, body));
}

export function useAddMeasurement(patientId: string) {
  const api = useApi();
  return useHealthMutation(patientId, (body: CreateMeasurementRequest) =>
    api.post<MeasurementDto>(`/patients/${patientId}/health/measurements`, body),
  );
}

export function useRemoveMeasurement(patientId: string) {
  const api = useApi();
  return useHealthMutation(patientId, (id: string) => api.delete<void>(`/patients/${patientId}/health/measurements/${id}`));
}
