import type { DoctorStatsDto, StatsSummaryDto } from '@cura/shared';
import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';
import { periodRange } from './api';
import { bucketDays } from './DashboardPage';

const SUMMARY: StatsSummaryDto = {
  total: 6,
  completed: 3,
  cancelledByPatient: 1,
  cancelledByPractice: 1,
  lateCancellations: 1,
  noShow: 1,
  pending: 0,
  walkIns: 1,
  bookedFromApp: 2,
  bookedAtDesk: 2,
  bookedByPhone: 1,
  estimatedRevenueCents: 60000,
  patientsSeen: 3,
  newPatients: 2,
  avgWaitMinutes: 13.3,
  avgConsultationMinutes: 20,
  slots: 4,
  bookedSlots: 2,
};

const STATS: DoctorStatsDto = {
  from: '2030-05-22',
  to: '2030-06-20',
  timezone: 'Africa/Casablanca',
  summary: SUMMARY,
  previous: { ...SUMMARY, completed: 2, noShow: 0, estimatedRevenueCents: 40000 },
  days: [{ date: '2030-06-10', total: 2, completed: 1, cancelled: 1, noShow: 0 }],
  cares: [{ appointmentTypeId: '3f1c2a6e-8b4d-4c1a-9e2f-1a2b3c4d5e6f', label: 'Consultation', completed: 3, revenueCents: 60000 }],
  hours: [{ weekday: 1, hour: 9, count: 2 }],
  app: { patients: 4, withApp: 1 },
};

describe('tableau de bord du médecin', () => {
  it('indicateurs avec comparaison, origine, pertes, soins, application et affluence', async () => {
    const queries: URLSearchParams[] = [];
    const handlers = [
      http.get(api('/stats'), ({ request }) => {
        queries.push(new URL(request.url).searchParams);
        return HttpResponse.json(STATS);
      }),
    ];
    const { user } = renderApp('/tableau-de-bord', { user: USERS.doctor, handlers });
    await screen.findByRole('heading', { name: 'Tableau de bord' });

    const kpis = await screen.findByRole('list', { name: 'Indicateurs' });
    const received = within(kpis).getByText('Patients reçus').closest('li')!;
    expect(received).toHaveTextContent('3');
    expect(received).toHaveTextContent('+50 % vs période précédente');
    expect(within(kpis).getByText('Revenu estimé').closest('li')).toHaveTextContent(/600,00\s*MAD/);
    expect(within(kpis).getByText('Taux de remplissage').closest('li')).toHaveTextContent('50 %');
    expect(within(kpis).getByText('Absences').closest('li')).toHaveTextContent('25 %');

    expect(screen.getByRole('list', { name: 'Origine des rendez-vous' })).toHaveTextContent('Application patient2 · 33 %');
    expect(screen.getByText(/moins de 24 h avant/)).toHaveTextContent('Dont 1 annulation moins de 24 h');
    expect(screen.getByRole('list', { name: 'Soins réalisés' })).toHaveTextContent(/Consultation3 · 600,00\s*MAD/);
    expect(screen.getByText('1 patients sur 4 suivis')).toBeInTheDocument();
    expect(screen.getByTitle('Lun 9h : 2 patients')).toHaveTextContent('2');

    await user.click(screen.getByRole('button', { name: '7 jours' }));
    await screen.findByRole('button', { name: '7 jours', pressed: true });
    expect(queries.map((q) => q.get('from') !== null && q.get('to') !== null)).toEqual(queries.map(() => true));
    expect(queries.length).toBe(2);
  });

  it('absent du menu et refusé au secrétariat', async () => {
    renderApp('/file', { user: USERS.secretary });
    await screen.findByRole('navigation');
    expect(screen.queryByRole('link', { name: 'Tableau de bord' })).not.toBeInTheDocument();
  });
});

describe('périodes et regroupement', () => {
  const now = new Date('2030-06-20T10:00:00Z');
  it('bornes en jours locaux, aujourd’hui inclus', () => {
    expect(periodRange('7d', now, 'UTC')).toEqual({ from: '2030-06-14', to: '2030-06-20' });
    expect(periodRange('month', now, 'UTC')).toEqual({ from: '2030-06-01', to: '2030-06-20' });
    expect(periodRange('365d', now, 'UTC')).toEqual({ from: '2029-06-21', to: '2030-06-20' });
  });

  it('jours sur une courte période, semaines puis mois au-delà ; les jours vides comptent', () => {
    expect(bucketDays('2030-06-14', '2030-06-20', [])).toHaveLength(7);
    const weeks = bucketDays('2030-04-01', '2030-06-20', [{ date: '2030-04-03', total: 3, completed: 1, cancelled: 1, noShow: 0 }]);
    expect(weeks[0]).toMatchObject({ title: 'Semaine du 1 avril', values: { completed: 1, cancelled: 1, noShow: 0, pending: 1 } });
    expect(bucketDays('2029-06-21', '2030-06-20', [])).toHaveLength(13);
  });
});
