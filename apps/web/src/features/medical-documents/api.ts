import type {
  CancelMedicalDocumentRequest,
  CreateMedicalDocumentRequest,
  LetterheadDto,
  LetterheadImage,
  MedicalDocumentDto,
  Page,
  UpdateLetterheadRequest,
} from '@cura/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useApi } from '@/lib/api/provider';
import { keys } from '@/lib/query-keys';

// --- Papier à en-tête -----------------------------------------------------------------------

export function useLetterhead(doctorId: string | null | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: keys.letterhead(doctorId ?? ''),
    enabled: Boolean(doctorId),
    queryFn: ({ signal }) => api.get<LetterheadDto>(`/doctors/${doctorId}/letterhead`, undefined, signal),
  });
}

function useLetterheadMutation<TVars>(doctorId: string, request: (vars: TVars) => Promise<LetterheadDto>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: (saved) => qc.setQueryData(keys.letterhead(doctorId), saved),
  });
}

export function useUpdateLetterhead(doctorId: string) {
  const api = useApi();
  return useLetterheadMutation(doctorId, (body: UpdateLetterheadRequest) =>
    api.put<LetterheadDto>(`/doctors/${doctorId}/letterhead`, body),
  );
}

export function useUploadLetterheadImage(doctorId: string) {
  const api = useApi();
  return useLetterheadMutation(doctorId, ({ image, file }: { image: LetterheadImage; file: File }) =>
    api.request<LetterheadDto>('PUT', `/doctors/${doctorId}/letterhead/${image}`, { file }),
  );
}

export function useRemoveLetterheadImage(doctorId: string) {
  const api = useApi();
  return useLetterheadMutation(doctorId, (image: LetterheadImage) => api.delete<LetterheadDto>(`/doctors/${doctorId}/letterhead/${image}`));
}

/**
 * Adresse locale (blob:) d'une image du papier à en-tête, rechargée quand l'en-tête change
 * (`version`). `ready` : chargée, absente ou illisible (on peut afficher ou imprimer sans attendre).
 * Libérée quand elle n'est plus affichée.
 */
export function useLetterheadImage(doctorId: string | null, image: LetterheadImage, present: boolean, version: string | null) {
  const api = useApi();
  const [state, setState] = useState<{ key: string; url: string | null } | null>(null);
  const key = `${doctorId}|${image}|${present}|${version}`;
  useEffect(() => {
    if (!doctorId || !present) {
      setState({ key, url: null });
      return;
    }
    let cancelled = false;
    let created: string | null = null;
    api
      .download(`/doctors/${doctorId}/letterhead/${image}`)
      .then((blob) => {
        if (cancelled) return;
        created = URL.createObjectURL(blob);
        setState({ key, url: created });
      })
      .catch(() => !cancelled && setState({ key, url: null }));
    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [api, doctorId, image, present, key]);
  const current = state?.key === key ? state : null;
  return { url: current?.url ?? null, ready: current !== null };
}

// --- Documents rédigés ---------------------------------------------------------------------

export function useMedicalDocuments(patientId: string) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: keys.medicalDocuments(patientId),
    queryFn: ({ pageParam, signal }) =>
      api.get<Page<MedicalDocumentDto>>(`/patients/${patientId}/medical-documents`, { cursor: pageParam, limit: 10 }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
    // Données de santé : pas gardées en mémoire après avoir quitté la fiche.
    gcTime: 0,
  });
}

function useDocumentMutation<TVars>(patientId: string, request: (vars: TVars) => Promise<MedicalDocumentDto>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: keys.medicalDocuments(patientId) }),
        qc.invalidateQueries({ queryKey: keys.consultations(patientId) }),
      ]),
  });
}

export function useCreateMedicalDocument(patientId: string) {
  const api = useApi();
  return useDocumentMutation(patientId, (body: CreateMedicalDocumentRequest) =>
    api.post<MedicalDocumentDto>(`/patients/${patientId}/medical-documents`, body),
  );
}

export function useCancelMedicalDocument(patientId: string) {
  const api = useApi();
  return useDocumentMutation(patientId, ({ id, body }: { id: string; body: CancelMedicalDocumentRequest }) =>
    api.post<MedicalDocumentDto>(`/patients/${patientId}/medical-documents/${id}/cancel`, body),
  );
}
