import type { AccountDto, CreateDoctorRequest, CreateStaffUserRequest, DoctorDto, Page, UserDto } from '@cura/shared';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { doctorsKey } from '@/features/doctors/doctor-context';
import { useApi } from '@/lib/api/provider';

const ACCOUNTS = ['accounts'] as const;

/** Comptes du personnel (par défaut, l'API ne liste que le personnel), paginés. */
export function useAccounts() {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: ACCOUNTS,
    queryFn: ({ pageParam, signal }) => api.get<Page<AccountDto>>('/users', { cursor: pageParam, limit: 20 }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
}

export function useCreateAccount() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateStaffUserRequest) => api.post<UserDto>('/users', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ACCOUNTS }),
  });
}

/** Désactivation : l'accès est coupé immédiatement sur tous les appareils (révocation côté API). */
export function useSetAccountActive() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      api.post<AccountDto>(`/users/${id}/${active ? 'reactivate' : 'deactivate'}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ACCOUNTS }),
  });
}

export function useCreateDoctor() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateDoctorRequest) => api.post<DoctorDto>('/doctors', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: doctorsKey }),
  });
}
