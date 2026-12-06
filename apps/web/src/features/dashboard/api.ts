import { addDays, type DoctorStatsDto, localDate } from '@cura/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useApi } from '@/lib/api/provider';

export type PeriodKey = '7d' | '30d' | 'month' | '90d' | '365d';

export const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: '7d', label: '7 jours' },
  { key: '30d', label: '30 jours' },
  { key: 'month', label: 'Ce mois' },
  { key: '90d', label: '3 mois' },
  { key: '365d', label: '12 mois' },
];

/** Bornes de la période (jours locaux du médecin, aujourd'hui inclus). */
export function periodRange(key: PeriodKey, now: Date, tz: string): { from: string; to: string } {
  const to = localDate(now, tz);
  if (key === 'month') return { from: `${to.slice(0, 8)}01`, to };
  const days = { '7d': 7, '30d': 30, '90d': 90, '365d': 365 }[key];
  return { from: addDays(to, 1 - days), to };
}

export function useDoctorStats(range: { from: string; to: string }) {
  const api = useApi();
  return useQuery({
    queryKey: ['stats', range.from, range.to],
    queryFn: ({ signal }) => api.get<DoctorStatsDto>('/stats', range, signal),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}
