import type { DocumentCategory, DocumentDto, DocumentUsageDto, Page, UpdateDocumentRequest, UploadDocumentQuery } from '@cura/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiClient } from '@/lib/api/client';
import { useApi } from '@/lib/api/provider';
import { keys } from '@/lib/query-keys';

/** Documents du dossier, plus récents d'abord (20 par page), filtrables par catégorie. */
export function useDocuments(patientId: string, category: DocumentCategory | undefined) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: [...keys.documents(patientId), 'list', category ?? 'all'],
    queryFn: ({ pageParam, signal }) =>
      api.get<Page<DocumentDto>>(`/patients/${patientId}/documents`, { category, cursor: pageParam, limit: 20 }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
    // Données de santé : pas gardées en mémoire après avoir quitté la fiche.
    gcTime: 0,
  });
}

export function useDocumentUsage(patientId: string) {
  const api = useApi();
  return useQuery({
    queryKey: [...keys.documents(patientId), 'usage'],
    queryFn: ({ signal }) => api.get<DocumentUsageDto>(`/patients/${patientId}/documents/usage`, undefined, signal),
  });
}

function useDocumentsMutation<TVars, TResult>(patientId: string, request: (api: ApiClient, vars: TVars) => Promise<TResult>) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: TVars) => request(api, vars),
    onSuccess: async () => {
      // Un document peut être rattaché à un compte rendu : le suivi des consultations le montre aussi.
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.documents(patientId) }),
        qc.invalidateQueries({ queryKey: keys.consultations(patientId) }),
      ]);
    },
  });
}

export const useUploadDocument = (patientId: string) =>
  useDocumentsMutation(patientId, (api, { meta, file }: { meta: UploadDocumentQuery; file: File }) =>
    api.upload<DocumentDto>(`/patients/${patientId}/documents`, meta, file),
  );

export const useUpdateDocument = (patientId: string) =>
  useDocumentsMutation(patientId, (api, { id, body }: { id: string; body: UpdateDocumentRequest }) =>
    api.patch<DocumentDto>(`/patients/${patientId}/documents/${id}`, body),
  );

export const useDeleteDocument = (patientId: string) =>
  useDocumentsMutation(patientId, (api, id: string) => api.delete<void>(`/patients/${patientId}/documents/${id}`));

/**
 * Ouvre le document dans un nouvel onglet (PDF et images s'affichent dans le navigateur).
 * L'onglet est ouvert AVANT le téléchargement : sinon le navigateur le bloquerait comme une fenêtre surgissante.
 */
export async function openDocument(api: ApiClient, doc: DocumentDto): Promise<void> {
  const tab = window.open('', '_blank');
  try {
    const blob = await api.download(`/patients/${doc.patientId}/documents/${doc.id}/file`);
    const url = URL.createObjectURL(new Blob([blob], { type: doc.mimeType }));
    if (tab) {
      tab.opener = null;
      tab.location.href = url;
    } else {
      saveBlob(url, doc.fileName);
    }
    // Le lien temporaire est libéré une fois le document chargé par l'onglet.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (err) {
    tab?.close();
    throw err;
  }
}

export async function downloadDocument(api: ApiClient, doc: DocumentDto): Promise<void> {
  const blob = await api.download(`/patients/${doc.patientId}/documents/${doc.id}/file`);
  const url = URL.createObjectURL(blob);
  saveBlob(url, doc.fileName);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function saveBlob(url: string, fileName: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
}
