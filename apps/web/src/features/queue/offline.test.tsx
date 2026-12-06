/**
 * Coupure d'internet au secrétariat : le programme du jour reste visible (lecture seule), et il s'affiche
 * même si la page est rechargée sans connexion. La copie gardée sur le poste disparaît à la déconnexion.
 */
import type { AppointmentTypeDto, QueueDto, QueueEntryDto } from '@cura/shared';
import { act, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { endSession } from '@/lib/api/provider';
import { loadOfflineProgram, saveOfflineProgram } from '@/lib/offline-program';
import { keys } from '@/lib/query-keys';
import { api, DOCTOR, page, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';
import { server } from '@/test/server';

const TYPE: AppointmentTypeDto = {
  id: '33333333-3333-4333-8333-333333333333',
  code: 'CONSULT',
  label: 'Consultation',
  durationMinutes: 20,
  colorHex: '#0F766E',
  bookableOnline: true,
  defaultPriceCents: 25000,
  isActive: true,
  doctorId: null,
};

const entry = (n: number, over: Partial<QueueEntryDto>): QueueEntryDto => ({
  appointmentId: `00000000-0000-4000-8000-00000000000${n}`,
  patientId: `00000000-0000-4000-9000-00000000000${n}`,
  patientFirstName: 'Patient',
  patientLastName: `N${n}`,
  appointmentTypeId: TYPE.id,
  startsAt: new Date().toISOString(),
  status: 'scheduled',
  version: 1,
  checkedInAt: null,
  consultationStartedAt: null,
  position: null,
  isLate: false,
  isWalkIn: false,
  note: null,
  group: null,
  ...over,
});

const QUEUE: QueueDto = {
  doctorId: DOCTOR.id,
  date: '2030-01-20',
  inConsultation: entry(1, { patientFirstName: 'Omar', patientLastName: 'Tazi', status: 'in_consultation' }),
  waiting: [entry(2, { patientFirstName: 'Amina', patientLastName: 'Amrani', status: 'checked_in', position: 1, group: 'due' })],
  expected: [entry(3, { patientFirstName: 'Leila', patientLastName: 'Berrada', status: 'confirmed' })],
};

const handlers = [
  http.get(api('/queue'), () => HttpResponse.json(QUEUE)),
  http.get(api('/appointment-types'), () => HttpResponse.json(page([TYPE]))),
];

describe('programme du jour hors connexion', () => {
  it('internet coupé : le programme reste affiché, en lecture seule, puis tout revient avec la connexion', async () => {
    const { queryClient } = renderApp('/file', { user: USERS.secretary, handlers });
    expect(await screen.findByText('Omar Tazi')).toBeInTheDocument();

    // Copie gardée sur le poste : le strict nécessaire, sans la version interne ni la note.
    await waitFor(() => expect(loadOfflineProgram()?.waiting[0]?.patientFirstName).toBe('Amina'));
    const saved = loadOfflineProgram()!;
    expect(saved.doctorName).toBe('Karim Alaoui');
    expect(saved.cares).toEqual({ [TYPE.id]: 'Consultation' });
    expect(JSON.stringify(saved)).not.toContain('"version"');

    // Le serveur ne répond plus (box internet coupée, réseau local actif).
    server.use(http.get(api('/queue'), () => HttpResponse.error()));
    await act(() => queryClient.refetchQueries({ queryKey: keys.queue(DOCTOR.id) }));
    expect(await screen.findByText('Connexion perdue')).toBeInTheDocument();
    expect(screen.getByText(/Programme du jour tel qu’à \d{2}:\d{2}/)).toBeInTheDocument();
    expect(screen.getByText('Omar Tazi')).toBeInTheDocument();
    expect(screen.getByText('Amina Amrani')).toBeInTheDocument();
    expect(screen.getByText('Leila Berrada')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Arrivé' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Patient sans rendez-vous' })).toBeDisabled();

    // Retour de la connexion.
    server.use(http.get(api('/queue'), () => HttpResponse.json(QUEUE)));
    await act(() => queryClient.refetchQueries({ queryKey: keys.queue(DOCTOR.id) }));
    await waitFor(() => expect(screen.queryByText('Connexion perdue')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Arrivé' })).toBeEnabled();
  });

  it('le navigateur se sait hors ligne : bandeau et boutons désactivés aussitôt', async () => {
    renderApp('/file', { user: USERS.secretary, handlers });
    expect(await screen.findByText('Omar Tazi')).toBeInTheDocument();
    act(() => void window.dispatchEvent(new Event('offline')));
    expect(await screen.findByText('Connexion perdue')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Arrivé' })).toBeDisabled();
    act(() => void window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(screen.queryByText('Connexion perdue')).not.toBeInTheDocument());
  });

  it('page rechargée sans connexion : le dernier programme du jour enregistré sur ce poste', async () => {
    saveOfflineProgram({ userId: USERS.secretary.id, doctor: DOCTOR, queue: QUEUE, free: [], cares: { [TYPE.id]: 'Consultation' } });
    renderApp('/file', { handlers: [http.get(api('/auth/me'), () => HttpResponse.error())] });
    expect(await screen.findByRole('heading', { name: 'Programme du jour · Dr Karim Alaoui' })).toBeInTheDocument();
    expect(screen.getByText('Omar Tazi')).toBeInTheDocument();
    expect(screen.getByText('Amina Amrani')).toBeInTheDocument();
    expect(screen.getByText('Leila Berrada')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Réessayer la connexion' })).toBeInTheDocument();
  });

  it('programme d’un autre jour : ignoré et effacé ; sans copie, le message d’erreur habituel', async () => {
    saveOfflineProgram({
      userId: USERS.secretary.id,
      doctor: DOCTOR,
      queue: QUEUE,
      free: [],
      cares: {},
      now: new Date(Date.now() - 86_400_000),
    });
    renderApp('/file', { handlers: [http.get(api('/auth/me'), () => HttpResponse.error())] });
    expect(await screen.findByText(/Serveur injoignable/)).toBeInTheDocument();
    expect(screen.queryByText('Omar Tazi')).not.toBeInTheDocument();
    expect(localStorage.getItem('cura.offlineProgram')).toBeNull();
  });

  it('fin de session (déconnexion, session expirée) : la copie du poste est effacée', async () => {
    saveOfflineProgram({ userId: USERS.secretary.id, doctor: DOCTOR, queue: QUEUE, free: [], cares: {} });
    expect(loadOfflineProgram()).not.toBeNull();
    const { queryClient } = renderApp('/connexion');
    await waitFor(() => expect(queryClient.getQueryData(['session'])).toBeNull());
    endSession(queryClient);
    expect(loadOfflineProgram()).toBeNull();
  });
});
