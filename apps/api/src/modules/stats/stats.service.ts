/**
 * Tableau de bord du médecin : réservé au médecin lui-même (pas au remplaçant, pas au secrétariat),
 * parce qu'il montre son activité et une estimation de ses revenus.
 */
import type { DoctorStatsDto, StatsQuery } from '@cura/shared';
import { ForbiddenError, NotFoundError } from '../../common/errors';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { StatsRepository } from './stats.repository';

const DAY_MS = 86_400_000;
const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** Période de même durée juste avant [from, to]. */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const length = dayMs(to) - dayMs(from) + DAY_MS;
  return { from: toDay(dayMs(from) - length), to: toDay(dayMs(from) - DAY_MS) };
}

export class StatsService {
  constructor(private readonly repo: StatsRepository) {}

  async forDoctor(query: StatsQuery, principal: AuthPrincipal): Promise<DoctorStatsDto> {
    if (principal.role !== 'doctor' || principal.rep || !principal.did) {
      throw new ForbiddenError('Le tableau de bord est réservé au médecin');
    }
    const doctorId = principal.did;
    const timezone = await this.repo.timezone(doctorId);
    if (!timezone) throw new NotFoundError('Médecin');
    const { from, to } = query;
    const before = previousPeriod(from, to);
    const [summary, previous, days, cares, hours, app] = await Promise.all([
      this.repo.summary(doctorId, from, to),
      this.repo.summary(doctorId, before.from, before.to),
      this.repo.days(doctorId, from, to),
      this.repo.cares(doctorId, from, to),
      this.repo.hours(doctorId, from, to),
      this.repo.appAdoption(doctorId),
    ]);
    return { from, to, timezone, summary, previous, days, cares, hours, app };
  }
}
