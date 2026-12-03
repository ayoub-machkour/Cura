import type { AppointmentStatus } from '@cura/shared';
import { describe, expect, it } from 'vitest';
import { matchesStatusFilter, STATUS_FILTERS } from './status';

const a = (status: AppointmentStatus, slotId: string | null = 'slot') => ({ status, slotId });

describe('filtres de statut du guichet', () => {
  it.each([
    ['to_confirm', a('scheduled'), true],
    ['to_confirm', a('confirmed'), false],
    ['confirmed', a('confirmed'), true],
    ['present', a('checked_in'), true],
    ['present', a('in_consultation'), true],
    ['present', a('completed'), false],
    ['walk_in', a('checked_in', null), true],
    ['walk_in', a('checked_in'), false],
    ['completed', a('completed'), true],
    ['cancelled', a('cancelled'), true],
    ['no_show', a('no_show'), true],
    ['no_show', a('cancelled'), false],
  ] as const)('%s × %o → %s', (filter, appt, expected) => {
    expect(matchesStatusFilter(appt, filter)).toBe(expected);
  });

  it('« Tous » laisse tout passer', () => {
    for (const s of ['scheduled', 'cancelled', 'no_show'] as const) expect(matchesStatusFilter(a(s), 'all')).toBe(true);
    expect(STATUS_FILTERS[0].id).toBe('all');
  });
});
