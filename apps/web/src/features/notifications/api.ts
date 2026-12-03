import type { NotificationDto, Page, UnreadCountDto } from '@cura/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/lib/api/provider';
import { keys } from '@/lib/query-keys';

const PAGE_SIZE = 15;
/** Filet de sécurité : le temps réel prévient d'habitude, mais pas pour les médecins non suivis. */
const UNREAD_REFRESH_MS = 60_000;

/** Nombre de non lues (le serveur plafonne à 100 : on affiche « 99+ »). */
export function useUnreadCount() {
  const api = useApi();
  return useQuery({
    queryKey: keys.notificationsUnread,
    queryFn: ({ signal }) => api.get<UnreadCountDto>('/notifications/unread-count', undefined, signal),
    refetchInterval: UNREAD_REFRESH_MS,
  });
}

/** Historique, du plus récent au plus ancien, page par page (« Voir plus »). */
export function useNotificationHistory(enabled: boolean) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: keys.notificationsList,
    queryFn: ({ pageParam, signal }) => api.get<Page<NotificationDto>>('/notifications', { cursor: pageParam, limit: PAGE_SIZE }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
    enabled,
  });
}

export function useInvalidateNotifications() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: keys.notifications });
}

export function useMarkRead() {
  const api = useApi();
  const invalidate = useInvalidateNotifications();
  return useMutation({ mutationFn: (id: string) => api.post<void>(`/notifications/${id}/read`), onSettled: invalidate });
}

export function useMarkAllRead() {
  const api = useApi();
  const invalidate = useInvalidateNotifications();
  return useMutation({ mutationFn: () => api.post<void>('/notifications/read-all'), onSettled: invalidate });
}
