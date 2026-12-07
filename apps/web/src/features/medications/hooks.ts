import type { HealthProfileDto } from '@cura/shared';
import { useQuery } from '@tanstack/react-query';
import { useApi } from '@/lib/api/provider';
import { keys } from '@/lib/query-keys';
import { loadMedicationCatalog } from './catalog';

/** Liste des médicaments (chargée une fois, gardée pour la session ; `enabled` : seulement si utile). */
export function useMedicationCatalog(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['medications', 'catalog'],
    queryFn: loadMedicationCatalog,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
}

/** Allergies notées au dossier de santé du patient (libellés tels qu'écrits). */
export function usePatientAllergies(patientId: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.healthProfile(patientId),
    queryFn: ({ signal }) => api.get<HealthProfileDto>(`/patients/${patientId}/health`, undefined, signal),
    // Données de santé : pas de conservation en cache au-delà de l'écran.
    gcTime: 0,
    select: (h) => h.entries.filter((e) => e.kind === 'allergy').map((e) => e.label),
  });
}
