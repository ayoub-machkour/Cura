import type { ConsultationDto, PatientDto, VisitRecordDto } from '@cura/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, DOCTOR, page, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';

const AMINA: PatientDto = {
  id: 'bbbbbbbb-0000-4000-8000-000000000001',
  firstName: 'Amina',
  lastName: 'Amrani',
  birthDate: '1990-04-12',
  sex: 'F',
  phone: '+212612345678',
  email: null,
  nationalId: null,
  coverage: null,
  createdAt: '2030-01-01T00:00:00Z',
};

const REPORT: ConsultationDto = {
  id: 'cccccccc-0000-4000-8000-000000000001',
  reason: 'Toux depuis 5 jours',
  patientSummary: 'Bronchite. Reposez-vous 3 jours.',
  clinical: { examination: 'Sibilants bilatéraux', diagnosis: 'Bronchite aiguë', plan: 'Repos 3 jours' },
  author: { name: 'Karim Alaoui', asReplacement: false },
  createdAt: '2030-03-12T09:30:00Z',
  updatedAt: '2030-03-12T09:30:00Z',
  canEdit: true,
};

const visit = (over: Partial<VisitRecordDto> = {}): VisitRecordDto => ({
  key: REPORT.id,
  at: '2030-03-12T09:15:00Z',
  doctor: { id: DOCTOR.id, name: 'Karim Alaoui' },
  appointment: {
    id: 'eeeeeeee-0000-4000-8000-000000000001',
    appointmentTypeId: 'ffffffff-0000-4000-8000-000000000001',
    typeLabel: 'Consultation',
    bookedAt: '2030-03-02T14:10:00Z',
    startsAt: '2030-03-12T09:00:00Z',
    checkedInAt: '2030-03-12T08:52:00Z',
    startedAt: '2030-03-12T09:15:00Z',
    completedAt: '2030-03-12T09:35:00Z',
    isWalkIn: false,
  },
  consultation: REPORT,
  documents: [],
  medicalDocuments: [],
  ...over,
});

const base = [
  http.get(api(`/patients/${AMINA.id}`), () => HttpResponse.json(AMINA)),
  http.get(api(`/patients/${AMINA.id}/appointments`), () => HttpResponse.json(page([]))),
  http.get(api(`/patients/${AMINA.id}/medical-profile`), () =>
    HttpResponse.json({
      patientId: AMINA.id,
      bloodType: null,
      emergencyContactName: null,
      emergencyContactPhone: null,
      notes: null,
      updatedAt: null,
    }),
  ),
];
const timeline = (items: VisitRecordDto[]) => http.get(api(`/patients/${AMINA.id}/consultations`), () => HttpResponse.json(page(items)));
const card = async () => (await screen.findByRole('heading', { name: 'Suivi des consultations' })).closest('#suivi') as HTMLElement;

describe('suivi des consultations', () => {
  it('chaque visite avec ses étapes datées, le compte rendu, et ce que voit le patient', async () => {
    renderApp(`/patients/${AMINA.id}`, { user: USERS.doctor, handlers: [...base, timeline([visit()])] });
    const suivi = await card();
    const visitItem = await within(suivi).findByRole('article');
    const steps = within(visitItem).getByRole('list', { name: 'Étapes de la visite' });
    expect(
      within(steps)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'Rendez-vous pris le 02/03/2030 pour 09:00',
      '08:52 Arrivé au cabinet',
      '09:15 Appelé en consultation',
      '09:35 Consultation terminée (20 min)',
    ]);
    expect(within(visitItem).getByText('Bronchite aiguë')).toBeInTheDocument();
    expect(within(visitItem).getByText('Sibilants bilatéraux')).toBeInTheDocument();
    expect(within(visitItem).getByText('Visible par le patient dans son application')).toBeInTheDocument();
    expect(within(visitItem).getByRole('button', { name: 'Corriger le compte rendu' })).toBeInTheDocument();
    expect(within(visitItem).getByRole('button', { name: 'Joindre un document (ordonnance, bilan…)' })).toBeInTheDocument();
  });

  it('visite sans compte rendu : le médecin l’écrit ; rubriques vides envoyées comme absentes', async () => {
    let sent: unknown;
    const pending = visit({ key: 'eeeeeeee-0000-4000-8000-000000000001', consultation: null });
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.doctor,
      handlers: [
        ...base,
        timeline([pending]),
        http.post(api(`/patients/${AMINA.id}/consultations`), async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json(REPORT, { status: 201 });
        }),
      ],
    });
    const suivi = await card();
    expect(await within(suivi).findByText('Pas encore de compte rendu pour cette visite.')).toBeInTheDocument();
    await user.click(within(suivi).getByRole('button', { name: 'Écrire le compte rendu' }));
    const dialog = await screen.findByRole('dialog', { name: 'Compte rendu de consultation' });

    // Rien d'écrit : refusé avant tout appel.
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer le compte rendu' }));
    expect(await within(dialog).findByText('Écrivez au moins une rubrique du compte rendu')).toBeInTheDocument();
    expect(sent).toBeUndefined();

    await user.type(within(dialog).getByLabelText(/^Diagnostic/), 'Angine');
    await user.type(within(dialog).getByLabelText(/^Résumé pour le patient/), 'Angine, antibiotique 6 jours.');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer le compte rendu' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent).toEqual({
      appointmentId: 'eeeeeeee-0000-4000-8000-000000000001',
      reason: null,
      examination: null,
      diagnosis: 'Angine',
      plan: null,
      patientSummary: 'Angine, antibiotique 6 jours.',
    });
  });

  it('correction : formulaire prérempli, envoi complet', async () => {
    let sent: unknown;
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.doctor,
      handlers: [
        ...base,
        timeline([visit()]),
        http.put(api(`/patients/${AMINA.id}/consultations/${REPORT.id}`), async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json(REPORT);
        }),
      ],
    });
    await user.click(await within(await card()).findByRole('button', { name: 'Corriger le compte rendu' }));
    const dialog = await screen.findByRole('dialog', { name: 'Corriger le compte rendu' });
    const diagnosis = within(dialog).getByLabelText(/^Diagnostic/);
    expect(diagnosis).toHaveValue('Bronchite aiguë');
    await user.clear(diagnosis);
    await user.type(diagnosis, 'Bronchite asthmatiforme');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer la correction' }));
    await waitFor(() => expect(sent).toMatchObject({ diagnosis: 'Bronchite asthmatiforme', reason: 'Toux depuis 5 jours' }));
  });

  it('consultation sans rendez-vous : date et heure, jamais dans le futur', async () => {
    let sent: { occurredAt?: string } | undefined;
    const { user } = renderApp(`/patients/${AMINA.id}`, {
      user: USERS.doctor,
      handlers: [
        ...base,
        timeline([]),
        http.post(api(`/patients/${AMINA.id}/consultations`), async ({ request }) => {
          sent = (await request.json()) as { occurredAt?: string };
          return HttpResponse.json(REPORT, { status: 201 });
        }),
      ],
    });
    const suivi = await card();
    expect(await within(suivi).findByText('Aucune consultation pour le moment')).toBeInTheDocument();
    await user.click(within(suivi).getByRole('button', { name: 'Noter une consultation sans rendez-vous' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Date de la consultation'), { target: { value: '2024-05-02' } });
    fireEvent.change(within(dialog).getByLabelText('Heure'), { target: { value: '10:30' } });
    await user.type(within(dialog).getByLabelText(/^Motif/), 'Avis sur bilan');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer le compte rendu' }));
    await waitFor(() => expect(sent?.occurredAt).toBe('2024-05-02T10:30:00.000Z'));

    // Une date future est refusée sur place.
    await user.click(within(suivi).getByRole('button', { name: 'Noter une consultation sans rendez-vous' }));
    const again = await screen.findByRole('dialog');
    fireEvent.change(within(again).getByLabelText('Date de la consultation'), { target: { value: '2999-01-01' } });
    await user.type(within(again).getByLabelText(/^Motif/), 'Plus tard');
    await user.click(within(again).getByRole('button', { name: 'Enregistrer le compte rendu' }));
    expect(await within(again).findByText('Une consultation ne peut pas être datée dans le futur.')).toBeInTheDocument();
  });

  it('stagiaire : lit le suivi, aucun bouton d’écriture ; secrétariat : pas de suivi', async () => {
    renderApp(`/patients/${AMINA.id}`, {
      user: USERS.intern,
      handlers: [...base, timeline([visit({ consultation: { ...REPORT, canEdit: false } })])],
    });
    const suivi = await card();
    expect(await within(suivi).findByText('Bronchite aiguë')).toBeInTheDocument();
    expect(within(suivi).queryByRole('button')).not.toBeInTheDocument();
  });

  it('secrétariat : la fiche ne montre pas le suivi', async () => {
    renderApp(`/patients/${AMINA.id}`, { user: USERS.secretary, handlers: base });
    expect(await screen.findByText('Amina Amrani')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Suivi des consultations' })).not.toBeInTheDocument();
  });
});
