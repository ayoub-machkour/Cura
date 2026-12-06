import type { CreateWaitlistEntryRequest, WaitlistEntryDto, WaitlistListDto } from '@cura/shared';
import { addDays } from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useWaitlistOffers } from '@/lib/realtime';
import { useApi } from '@/lib/session';

export const waitlistKey = ['me', 'waitlist'] as const;

/** Inscriptions du patient et de ses proches ; une place proposée apparaît aussitôt (rafraîchie souvent). */
export function useMyWaitlist() {
  const api = useApi();
  const qc = useQueryClient();
  useWaitlistOffers(useCallback(() => void qc.invalidateQueries({ queryKey: waitlistKey }), [qc]));
  return useQuery({
    queryKey: waitlistKey,
    queryFn: () => api.get<WaitlistListDto>('/waitlist/mine'),
    select: (r) => r.data,
    refetchInterval: 60_000,
  });
}

export function useJoinWaitlist() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateWaitlistEntryRequest) => api.post<WaitlistEntryDto>('/waitlist', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: waitlistKey }),
  });
}

export function useLeaveWaitlist() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/waitlist/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: waitlistKey }),
  });
}

export type WaitlistRange = 'week' | 'twoWeeks' | 'month';
const RANGE_DAYS: Record<WaitlistRange, number> = { week: 7, twoWeeks: 14, month: 30 };

/** Plage de jours à partir d'aujourd'hui (jours du cabinet), bornes incluses. */
export function rangeDates(range: WaitlistRange, today: string): { fromDate: string; toDate: string } {
  return { fromDate: today, toDate: addDays(today, RANGE_DAYS[range] - 1) };
}
