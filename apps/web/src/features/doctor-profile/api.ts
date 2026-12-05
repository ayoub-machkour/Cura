import type { DoctorProfileDto } from '@cura/shared';
import { useQuery } from '@tanstack/react-query';
import { useApi } from '@/lib/api/provider';

export const profileKey = (doctorId: string) => ['doctors', doctorId, 'profile'] as const;

/** Profil public du médecin (parcours, cabinet, couvertures acceptées). */
export function useDoctorProfile(doctorId: string) {
  const api = useApi();
  return useQuery({
    queryKey: profileKey(doctorId),
    queryFn: () => api.get<DoctorProfileDto>(`/public/doctors/${doctorId}/profile`),
  });
}
