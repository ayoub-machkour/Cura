import type { DocumentCategory, DocumentDto, DocumentUsageDto, Page, UploadDocumentQuery } from '@cura/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { ApiClient } from '@/lib/api';
import { discardFile, downloadFile, openWithViewer, type PickedFile, uploadFile } from '@/lib/files';
import { useMyDocumentEvents } from '@/lib/realtime';
import { useApi } from '@/lib/session';

export const documentKeys = {
  all: (patientId: string) => ['me', 'documents', patientId] as const,
};

/** Documents d'une personne, plus récents d'abord (20 par page), filtrables par catégorie. */
export function useDocuments(patientId: string | undefined, category: DocumentCategory | undefined) {
  const api = useApi();
  const qc = useQueryClient();
  // Document ajouté par le médecin pendant que la liste est ouverte : elle se met à jour seule.
  useMyDocumentEvents(
    useCallback(
      (event) => {
        if (event.data.patientId === patientId) void qc.invalidateQueries({ queryKey: documentKeys.all(event.data.patientId) });
      },
      [qc, patientId],
    ),
  );
  return useInfiniteQuery({
    queryKey: [...documentKeys.all(patientId ?? ''), 'list', category ?? 'all'],
    enabled: Boolean(patientId),
    queryFn: ({ pageParam }) => api.get<Page<DocumentDto>>(`/patients/${patientId}/documents`, { category, cursor: pageParam, limit: 20 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
    gcTime: 0,
  });
}

export function useDocumentUsage(patientId: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: [...documentKeys.all(patientId ?? ''), 'usage'],
    enabled: Boolean(patientId),
    queryFn: () => api.get<DocumentUsageDto>(`/patients/${patientId}/documents/usage`),
  });
}

export function useUploadDocument(patientId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ meta, file }: { meta: UploadDocumentQuery; file: PickedFile }) => {
      // Petite requête d'abord : renouvelle la session si elle a expiré, pour ne pas envoyer
      // jusqu'à 30 Mo pour rien (et vérifie l'accès au dossier).
      await api.get<DocumentUsageDto>(`/patients/${patientId}/documents/usage`);
      return api.transfer<DocumentDto>(`/patients/${patientId}/documents`, meta, (url, headers) => uploadFile(url, file, headers));
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: documentKeys.all(patientId) }),
  });
}

export function useDeleteDocument(patientId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/patients/${patientId}/documents/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: documentKeys.all(patientId) }),
  });
}

/** Résultat d'une ouverture : une image à afficher dans l'application, ou un PDF déjà ouvert puis refermé. */
export type OpenedDocument = { kind: 'image'; uri: string } | { kind: 'viewed' };

/**
 * Ouvre un document en LECTURE. Image : affichée dans l'application (fichier du cache, à retirer
 * à la fermeture avec `discardFile`). PDF : lecteur du téléphone, puis retiré du cache au retour.
 */
export async function openDocument(api: ApiClient, doc: DocumentDto): Promise<OpenedDocument> {
  let uri: string | undefined;
  await api.transfer<void>(`/patients/${doc.patientId}/documents/${doc.id}/file`, undefined, async (url, headers) => {
    const res = await downloadFile(url, doc.fileName, headers);
    uri = res.uri;
    // En cas d'erreur, le corps (JSON) n'est pas lu : message générique selon le statut.
    return { status: res.status === 200 ? 204 : res.status };
  });
  if (!uri) throw new Error('document not downloaded');
  if (doc.mimeType !== 'application/pdf') return { kind: 'image', uri };
  try {
    await openWithViewer(uri, doc.mimeType, doc.title);
  } finally {
    await discardFile(uri);
  }
  return { kind: 'viewed' };
}
