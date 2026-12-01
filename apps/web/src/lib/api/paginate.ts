import type { Page } from '@cura/shared';
import type { ApiClient, Query } from './client';

/**
 * Lit toutes les pages d'une liste BORNÉE par nature (ex. une journée d'agenda), avec un plafond
 * de sécurité : au-delà, on s'arrête plutôt que de boucler sans fin sur une réponse anormale.
 */
export async function fetchAllPages<T>(api: ApiClient, path: string, query: Query, signal?: AbortSignal, maxPages = 10): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const res = await api.get<Page<T>>(path, { ...query, limit: 100, cursor }, signal);
    items.push(...res.data);
    if (!res.page.hasMore || !res.page.nextCursor) return items;
    cursor = res.page.nextCursor;
  }
  return items;
}
