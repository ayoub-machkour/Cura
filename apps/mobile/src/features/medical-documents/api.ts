import type { LetterheadDto, MedicalDocumentDto, Page } from '@cura/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { discardFile, downloadFile } from '@/lib/files';
import { useApi } from '@/lib/session';

export const writtenKeys = {
  all: (patientId: string) => ['me', 'medical-documents', patientId] as const,
  letterhead: (doctorId: string) => ['letterhead', doctorId] as const,
};

/** Documents rédigés par le médecin et envoyés au patient (l'API ne donne que ceux-là), plus récents d'abord. */
export function useWrittenDocuments(patientId: string | undefined) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: writtenKeys.all(patientId ?? ''),
    enabled: Boolean(patientId),
    queryFn: ({ pageParam }) =>
      api.get<Page<MedicalDocumentDto>>(`/patients/${patientId}/medical-documents`, { cursor: pageParam, limit: 10 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
    // Données de santé : pas gardées en mémoire après avoir quitté l'écran.
    gcTime: 0,
  });
}

/** En-tête du médecin (nom, titres, cabinet) : la copie ressemble au papier remis au cabinet. */
export function useLetterhead(doctorId: string) {
  const api = useApi();
  return useQuery({
    queryKey: writtenKeys.letterhead(doctorId),
    queryFn: () => api.get<LetterheadDto>(`/doctors/${doctorId}/letterhead`),
  });
}

/**
 * Logo du cabinet, téléchargé dans le cache le temps de l'affichage puis retiré.
 * Le cachet et la signature ne sont jamais demandés : l'API les refuse d'ailleurs au patient.
 */
export function useLetterheadLogo(doctorId: string, present: boolean) {
  const api = useApi();
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    if (!present) return;
    let cancelled = false;
    let local: string | undefined;
    void api
      .transfer<void>(`/doctors/${doctorId}/letterhead/logo`, undefined, async (url, headers) => {
        const res = await downloadFile(url, 'logo', headers);
        local = res.uri;
        return { status: res.status === 200 ? 204 : res.status };
      })
      .then(() => {
        if (cancelled) {
          if (local) void discardFile(local);
        } else if (local) setUri(local);
      })
      // Sans logo, la copie reste lisible : l'erreur est sans conséquence.
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (local) void discardFile(local);
      setUri(null);
    };
  }, [api, doctorId, present]);
  return uri;
}
