import type { NoticeEvent, NotificationDto, Page, UnreadCountDto } from '@cura/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { visitKeys } from '@/features/consultations/api';
import { writtenKeys } from '@/features/medical-documents/api';
import { useMyAppointmentEvents, useMyDocumentEvents, useMyNotices } from '@/lib/realtime';
import { useApi } from '@/lib/session';

const PAGE_SIZE = 20;
/** Filet de sécurité si le temps réel est coupé (réseau mobile). */
const UNREAD_REFRESH_MS = 60_000;

export const notificationKeys = {
  all: ['me', 'notifications'] as const,
  list: ['me', 'notifications', 'list'] as const,
  unread: ['me', 'notifications', 'unread'] as const,
};

function useInvalidate() {
  const qc = useQueryClient();
  return useCallback(() => void qc.invalidateQueries({ queryKey: notificationKeys.all }), [qc]);
}

/** Non lues (pastille de l'onglet), à jour dès que le cabinet agit sur un rendez-vous de la famille. */
export function useUnreadCount() {
  const api = useApi();
  const refresh = useInvalidate();
  useMyAppointmentEvents(refresh);
  useMyDocumentEvents(refresh);
  // Document rédigé ou résumé de consultation : la cloche, et ce que le médecin vient d'écrire.
  const qc = useQueryClient();
  const onNotice = useCallback(
    (event: NoticeEvent) => {
      refresh();
      void qc.invalidateQueries({ queryKey: writtenKeys.all(event.data.patientId) });
      void qc.invalidateQueries({ queryKey: visitKeys.all(event.data.patientId) });
    },
    [qc, refresh],
  );
  useMyNotices(onNotice);
  return useQuery({
    queryKey: notificationKeys.unread,
    queryFn: () => api.get<UnreadCountDto>('/notifications/unread-count'),
    refetchInterval: UNREAD_REFRESH_MS,
  });
}

/** Historique du plus récent au plus ancien, page par page. */
export function useNotificationHistory() {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: notificationKeys.list,
    queryFn: ({ pageParam }) => api.get<Page<NotificationDto>>('/notifications', { cursor: pageParam, limit: PAGE_SIZE }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
}

export function useMarkRead() {
  const api = useApi();
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (id: string) => api.post<void>(`/notifications/${id}/read`), onSettled: invalidate });
}

export function useMarkAllRead() {
  const api = useApi();
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: () => api.post<void>('/notifications/read-all'), onSettled: invalidate });
}
