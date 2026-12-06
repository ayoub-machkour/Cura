import type { AccountDeletionStatusDto, DataExportDto } from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiClient } from '@/lib/api';
import { shareTextFile } from '@/lib/files';
import { useApi } from '@/lib/session';

export const deletionKey = ['me', 'account-deletion'] as const;

/** Suppression du compte prévue ? (affichée sur le profil tant qu'elle peut être annulée). */
export function useDeletionStatus() {
  const api = useApi();
  return useQuery({ queryKey: deletionKey, queryFn: () => api.get<AccountDeletionStatusDto>('/me/account-deletion') });
}

export function useRequestDeletion() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (password: string) => api.post<AccountDeletionStatusDto>('/me/account-deletion', { password }),
    onSuccess: (status) => qc.setQueryData(deletionKey, status),
  });
}

export function useCancelDeletion() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete<AccountDeletionStatusDto>('/me/account-deletion'),
    onSuccess: (status) => qc.setQueryData(deletionKey, status),
  });
}

/** Télécharge mes données (moi et mes proches) et les propose au partage du téléphone, en JSON lisible. */
export async function exportMyData(api: ApiClient, title: string): Promise<void> {
  const data = await api.get<DataExportDto>('/me/data-export');
  await shareTextFile(`cura-mes-donnees-${data.exportedAt.slice(0, 10)}.json`, JSON.stringify(data, null, 2), 'application/json', title);
}
