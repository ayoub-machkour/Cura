import type { UserDto } from '@cura/shared';
import { act, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, DOCTOR, page, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';
import { playChime } from './chime';
import { markOwnAction } from './team';

vi.mock('./chime', () => ({ playChime: vi.fn() }));

const PATIENT = {
  id: 'bbbbbbbb-0000-4000-8000-000000000001',
  firstName: 'Amina',
  lastName: 'El Amrani',
  birthDate: '1990-04-12',
  sex: 'F',
  phone: '+212612345678',
  email: null,
  nationalId: null,
  createdAt: '2030-01-01T00:00:00Z',
};
const TYPE = {
  id: '33333333-3333-4333-8333-333333333333',
  code: 'CONSULT',
  label: 'Consultation',
  durationMinutes: 30,
  colorHex: '#0F766E',
  bookableOnline: true,
  defaultPriceCents: 25000,
  isActive: true,
  doctorId: null,
};

const booked = (id: string, actor: 'patient' | 'cabinet' = 'patient') => ({
  id,
  type: 'appointment.booked',
  occurredAt: '2030-06-19T10:00:00Z',
  data: {
    id: 'c0000000-0000-4000-8000-000000000001',
    doctorId: DOCTOR.id,
    patientId: PATIENT.id,
    appointmentTypeId: TYPE.id,
    slotId: 'a0000000-0000-4000-8000-000000000001',
    isWalkIn: false,
    startsAt: '2030-06-20T09:30:00.000Z',
    endsAt: '2030-06-20T10:00:00.000Z',
    status: 'scheduled',
    source: actor === 'patient' ? 'mobile' : 'desk',
    actor,
    version: 1,
  },
});

const cancelled = (id: string, actor: 'patient' | 'cabinet') => {
  const event = booked(id, actor);
  return { ...event, type: 'appointment.cancelled', data: { ...event.data, status: 'cancelled', previousStatus: 'confirmed' } };
};
const confirmed = (id: string, actor: 'patient' | 'cabinet') => {
  const event = booked(id, actor);
  return { ...event, type: 'appointment.status_changed', data: { ...event.data, status: 'confirmed', previousStatus: 'scheduled' } };
};

const visit = (id: string, status: string, previousStatus: string | null, type = 'appointment.status_changed') => {
  const event = booked(id, 'cabinet');
  return { ...event, type, data: { ...event.data, status, previousStatus } };
};

const handlers = [
  http.get(api(`/patients/${PATIENT.id}`), () => HttpResponse.json(PATIENT)),
  http.get(api('/appointment-types'), () => HttpResponse.json(page([TYPE]))),
  http.get(api('/queue'), () =>
    HttpResponse.json({ doctorId: DOCTOR.id, date: '2030-06-20', inConsultation: null, waiting: [], expected: [] }),
  ),
];

async function setup(user: UserDto = USERS.secretary) {
  const app = renderApp('/file', { user, handlers });
  await screen.findByRole('heading', { name: 'File d’attente' });
  act(() => app.socket.serverConnect());
  return app;
}

async function openSettings(user: ReturnType<typeof renderApp>['user']) {
  await user.click(screen.getByRole('button', { name: /^Notifications/ }));
  await user.click(await screen.findByRole('button', { name: 'Réglages des notifications' }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(playChime).mockClear();
});

describe('notifications de réservation', () => {
  it('un patient réserve depuis l’application → alerte avec son nom, la date et le soin ; lien vers l’agenda du jour', async () => {
    const { socket, user, router } = await setup();
    act(() => socket.fire('appointment.booked', booked('evt-1')));

    const region = screen.getByLabelText('Alertes en direct');
    expect(await within(region).findByText('Nouveau rendez-vous en ligne')).toBeInTheDocument();
    expect(within(region).getByText(/Amina El Amrani · .*20 juin 2030 à 09:30 · Consultation/)).toBeInTheDocument();

    await user.click(within(region).getByRole('link', { name: 'Voir dans l’agenda' }));
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/agenda?jour=2030-06-20'));
    expect(within(region).queryByText('Nouveau rendez-vous en ligne')).not.toBeInTheDocument();
  });

  it('réservation saisie à l’accueil : pas d’alerte (on ne se notifie pas soi-même) ; même événement reçu deux fois : une seule alerte', async () => {
    const { socket } = await setup();
    act(() => socket.fire('appointment.booked', booked('evt-desk', 'cabinet')));
    act(() => socket.fire('appointment.booked', booked('evt-2')));
    act(() => socket.fire('appointment.booked', booked('evt-2')));
    const region = screen.getByLabelText('Alertes en direct');
    await within(region).findByText('Nouveau rendez-vous en ligne');
    await new Promise((r) => setTimeout(r, 50));
    expect(within(region).getAllByText('Nouveau rendez-vous en ligne')).toHaveLength(1);
  });

  it('désactivées depuis la cloche : plus aucune alerte, réglage mémorisé sur le poste', async () => {
    const { socket, user } = await setup();
    await openSettings(user);
    await user.click(await screen.findByRole('switch', { name: 'Alertes dans l’application' }));
    expect(screen.getByRole('switch', { name: 'Alertes dans l’application' })).toHaveAttribute('aria-checked', 'false');
    expect(JSON.parse(localStorage.getItem(`cura.notifications.${USERS.secretary.id}`)!)).toMatchObject({ enabled: false });

    act(() => socket.fire('appointment.booked', booked('evt-3')));
    await new Promise((r) => setTimeout(r, 50));
    expect(within(screen.getByLabelText('Alertes en direct')).queryByText('Nouveau rendez-vous en ligne')).not.toBeInTheDocument();
  });

  it('notifications Windows : demandées à l’activation, envoyées seulement quand l’onglet est en arrière-plan', async () => {
    const shown: { title: string; body?: string }[] = [];
    class FakeNotification {
      static permission: NotificationPermission = 'default';
      static requestPermission = vi.fn(async () => {
        FakeNotification.permission = 'granted';
        return 'granted' as NotificationPermission;
      });
      constructor(title: string, options?: NotificationOptions) {
        shown.push({ title, body: options?.body });
      }
    }
    vi.stubGlobal('Notification', FakeNotification);
    const { socket, user } = await setup();
    await openSettings(user);
    await user.click(await screen.findByRole('switch', { name: /Notifications de Windows/ }));
    expect(FakeNotification.requestPermission).toHaveBeenCalledOnce();
    expect(screen.getByRole('switch', { name: /Notifications de Windows/ })).toHaveAttribute('aria-checked', 'true');

    // Onglet affiché : l'alerte à l'écran suffit.
    act(() => socket.fire('appointment.booked', booked('evt-4')));
    await within(screen.getByLabelText('Alertes en direct')).findByText(/Amina El Amrani/);
    expect(shown).toHaveLength(0);

    // Onglet en arrière-plan : notification du système.
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => socket.fire('appointment.booked', booked('evt-5')));
    await waitFor(() =>
      expect(shown).toEqual([{ title: 'Nouveau rendez-vous en ligne', body: expect.stringContaining('Amina El Amrani') }]),
    );
  });

  it('un patient annule depuis l’application → alerte distincte et son « annulation » ; annulation par le cabinet : rien', async () => {
    const { socket } = await setup();
    act(() => socket.fire('appointment.cancelled', cancelled('evt-c1', 'cabinet')));
    act(() => socket.fire('appointment.cancelled', cancelled('evt-c2', 'patient')));
    const region = screen.getByLabelText('Alertes en direct');
    expect(await within(region).findByText('Rendez-vous annulé par le patient')).toBeInTheDocument();
    expect(within(region).getByText(/Amina El Amrani · .*20 juin 2030 à 09:30/)).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(within(region).getAllByRole('status')).toHaveLength(1);
    expect(playChime).toHaveBeenCalledExactlyOnceWith('cancelled');
  });

  it('son : joué à chaque alerte, coupé depuis la cloche (aperçu quand on le réactive)', async () => {
    const { socket, user } = await setup();
    act(() => socket.fire('appointment.booked', booked('evt-s1')));
    await within(screen.getByLabelText('Alertes en direct')).findByText('Nouveau rendez-vous en ligne');
    expect(playChime).toHaveBeenCalledExactlyOnceWith('booked');

    await openSettings(user);
    await user.click(await screen.findByRole('switch', { name: 'Son' }));
    expect(JSON.parse(localStorage.getItem(`cura.notifications.${USERS.secretary.id}`)!)).toMatchObject({ sound: false });
    act(() => socket.fire('appointment.booked', booked('evt-s2')));
    await waitFor(() => expect(within(screen.getByLabelText('Alertes en direct')).getAllByRole('status')).toHaveLength(2));
    expect(playChime).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('switch', { name: 'Son' }));
    expect(playChime).toHaveBeenCalledTimes(2);
  });

  it('médecin : reçoit aussi les alertes de son agenda', async () => {
    const { socket } = await setup(USERS.doctor);
    act(() => socket.fire('appointment.booked', booked('evt-6')));
    expect(await within(screen.getByLabelText('Alertes en direct')).findByText('Nouveau rendez-vous en ligne')).toBeInTheDocument();
  });
});

describe('confirmations', () => {
  it('le patient confirme sa présence → alerte ; confirmation saisie par le cabinet : rien', async () => {
    const { socket } = await setup();
    act(() => socket.fire('appointment.status_changed', confirmed('evt-k1', 'cabinet')));
    act(() => socket.fire('appointment.status_changed', confirmed('evt-k2', 'patient')));
    const region = screen.getByLabelText('Alertes en direct');
    expect(await within(region).findByText('Présence confirmée par le patient')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(within(region).getAllByRole('status')).toHaveLength(1);
  });
});

const notif = (id: number, patch: Record<string, unknown> = {}) => ({
  id: String(id),
  kind: 'booked_online',
  createdAt: new Date(Date.now() - id * 60_000).toISOString(),
  read: false,
  patient: { id: PATIENT.id, firstName: 'Amina', lastName: 'El Amrani' },
  doctorId: DOCTOR.id,
  appointmentId: 'c0000000-0000-4000-8000-000000000001',
  appointmentTypeId: TYPE.id,
  startsAt: '2030-06-20T09:30:00.000Z',
  document: null,
  ...patch,
});

describe('historique (cloche)', () => {
  function historyHandlers(state: { unread: number; reads: string[]; readAll: number; cursors: (string | null)[] }) {
    return [
      http.get(api('/notifications/unread-count'), () => HttpResponse.json({ count: state.unread })),
      http.get(api('/notifications'), ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor');
        state.cursors.push(cursor);
        return cursor
          ? HttpResponse.json(page([notif(3, { kind: 'cancelled_by_patient', read: true })]))
          : HttpResponse.json(page([notif(1), notif(2, { kind: 'confirmed_by_patient', read: true })], 'next-cursor'));
      }),
      http.post(api('/notifications/:id/read'), ({ params }) => {
        state.reads.push(String(params.id));
        state.unread = Math.max(0, state.unread - 1);
        return new HttpResponse(null, { status: 204 });
      }),
      http.post(api('/notifications/read-all'), () => {
        state.readAll++;
        state.unread = 0;
        return new HttpResponse(null, { status: 204 });
      }),
    ];
  }

  it('pastille des non lues ; liste du plus récent au plus ancien ; « Voir plus » charge la page suivante', async () => {
    const state = { unread: 1, reads: [], readAll: 0, cursors: [] as (string | null)[] };
    const { user } = renderApp('/file', { user: USERS.secretary, handlers: [...handlers, ...historyHandlers(state)] });
    const bell = await screen.findByRole('button', { name: 'Notifications, 1 non lue' });
    await user.click(bell);

    const list = await screen.findByRole('list', { name: 'Historique des notifications' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText('Nouveau rendez-vous en ligne')).toBeInTheDocument();
    expect(within(items[0]!).getByText(/Amina El Amrani · .*20 juin 2030 à 09:30 · Consultation/)).toBeInTheDocument();
    expect(within(items[0]!).getByText('Non lue')).toBeInTheDocument();
    expect(within(items[0]!).getByText('il y a 1 min')).toBeInTheDocument();
    expect(within(items[1]!).getByText('Présence confirmée par le patient')).toBeInTheDocument();
    expect(within(items[1]!).queryByText('Non lue')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Voir plus' }));
    expect(await within(list).findByText('Rendez-vous annulé par le patient')).toBeInTheDocument();
    expect(state.cursors).toEqual([null, 'next-cursor']);
    expect(screen.queryByRole('button', { name: 'Voir plus' })).not.toBeInTheDocument();
  });

  it('cliquer une notification : marquée lue et ouverture de l’agenda du jour', async () => {
    const state = { unread: 1, reads: [] as string[], readAll: 0, cursors: [] };
    const { user, router } = renderApp('/file', { user: USERS.secretary, handlers: [...handlers, ...historyHandlers(state)] });
    await user.click(await screen.findByRole('button', { name: 'Notifications, 1 non lue' }));
    await user.click(await screen.findByRole('button', { name: /Nouveau rendez-vous en ligne/ }));

    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/agenda?jour=2030-06-20'));
    expect(state.reads).toEqual(['1']);
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeInTheDocument();
    // Déjà lue : pas de nouvel appel.
    await user.click(screen.getByRole('button', { name: 'Notifications' }));
    await user.click(await screen.findByRole('button', { name: /Présence confirmée par le patient/ }));
    expect(state.reads).toEqual(['1']);
  });

  it('« Tout marquer comme lu » ; désactivé quand tout est lu', async () => {
    const state = { unread: 150, reads: [], readAll: 0, cursors: [] };
    const { user } = renderApp('/file', { user: USERS.secretary, handlers: [...handlers, ...historyHandlers(state)] });
    const bell = await screen.findByRole('button', { name: 'Notifications, 99+ non lues' });
    expect(within(bell).getByText('99+')).toBeInTheDocument();
    await user.click(bell);
    await user.click(await screen.findByRole('button', { name: 'Tout marquer comme lu' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tout marquer comme lu' })).toBeDisabled());
    expect(state.readAll).toBe(1);
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument();
  });

  it('un événement en direct met à jour la pastille, même alertes coupées', async () => {
    const state = { unread: 0, reads: [], readAll: 0, cursors: [] };
    const app = renderApp('/file', { user: USERS.secretary, handlers: [...handlers, ...historyHandlers(state)] });
    await screen.findByRole('heading', { name: 'File d’attente' });
    act(() => app.socket.serverConnect());
    await openSettings(app.user);
    await app.user.click(await screen.findByRole('switch', { name: 'Alertes dans l’application' }));
    await app.user.keyboard('{Escape}');

    state.unread = 1;
    act(() => app.socket.fire('appointment.booked', booked('evt-live')));
    expect(await screen.findByRole('button', { name: 'Notifications, 1 non lue' })).toBeInTheDocument();
    expect(within(screen.getByLabelText('Alertes en direct')).queryByRole('status')).not.toBeInTheDocument();
  });

  it('historique vide : message clair', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Notifications' }));
    expect(await screen.findByText('Aucune notification pour le moment.')).toBeInTheDocument();
  });
});

describe('suivi de l’équipe (médecin ↔ accueil)', () => {
  it('accueil : le médecin appelle puis termine la consultation → deux alertes, lien vers la file', async () => {
    const { socket, user, router } = await setup();
    act(() => socket.fire('appointment.status_changed', visit('evt-t1', 'in_consultation', 'checked_in')));
    const region = screen.getByLabelText('Alertes en direct');
    expect(await within(region).findByText('Patient appelé en consultation')).toBeInTheDocument();
    act(() => socket.fire('appointment.status_changed', visit('evt-t2', 'completed', 'in_consultation')));
    expect(await within(region).findByText('Consultation terminée')).toBeInTheDocument();
    expect(within(region).getAllByText('Amina El Amrani · Consultation')).toHaveLength(2);
    expect(playChime).toHaveBeenCalledWith('team');

    await user.click(within(region).getAllByRole('link', { name: 'Voir la file d’attente' })[1]!);
    await waitFor(() => expect(router.state.location.pathname).toBe('/file'));
  });

  it('accueil : pas d’alerte d’arrivée (c’est l’accueil qui les enregistre)', async () => {
    const { socket } = await setup();
    act(() => socket.fire('appointment.status_changed', visit('evt-t3', 'checked_in', 'confirmed')));
    await new Promise((r) => setTimeout(r, 50));
    expect(within(screen.getByLabelText('Alertes en direct')).queryAllByRole('status')).toHaveLength(0);
  });

  it('médecin : patient arrivé (rendez-vous ou sans rendez-vous) ; pas d’alerte pour ses propres consultations', async () => {
    const { socket } = await setup(USERS.doctor);
    act(() => socket.fire('appointment.status_changed', visit('evt-t4', 'checked_in', 'confirmed')));
    act(() => socket.fire('appointment.booked', visit('evt-t5', 'checked_in', null, 'appointment.booked')));
    act(() => socket.fire('appointment.status_changed', visit('evt-t6', 'in_consultation', 'checked_in')));
    const region = screen.getByLabelText('Alertes en direct');
    await waitFor(() => expect(within(region).getAllByText('Patient arrivé')).toHaveLength(2));
    expect(within(region).getAllByText('Amina El Amrani est en salle d’attente · Consultation')).toHaveLength(2);
    await new Promise((r) => setTimeout(r, 50));
    expect(within(region).queryByText('Patient appelé en consultation')).not.toBeInTheDocument();
  });

  it('action faite depuis ce poste : pas d’alerte (on ne se notifie pas soi-même)', async () => {
    const { socket } = await setup(USERS.doctor);
    markOwnAction(booked('x').data.id, 'checked_in');
    act(() => socket.fire('appointment.status_changed', visit('evt-t7', 'checked_in', 'scheduled')));
    await new Promise((r) => setTimeout(r, 50));
    expect(within(screen.getByLabelText('Alertes en direct')).queryAllByRole('status')).toHaveLength(0);
  });

  it('réglage « Suivi de l’équipe » coupé : plus d’alerte d’équipe', async () => {
    const { socket, user } = await setup();
    await openSettings(user);
    await user.click(await screen.findByRole('switch', { name: /Suivi de l’équipe/ }));
    expect(JSON.parse(localStorage.getItem(`cura.notifications.${USERS.secretary.id}`)!)).toMatchObject({ team: false });
    act(() => socket.fire('appointment.status_changed', visit('evt-t8', 'completed', 'in_consultation')));
    await new Promise((r) => setTimeout(r, 50));
    expect(within(screen.getByLabelText('Alertes en direct')).queryAllByRole('status')).toHaveLength(0);
  });
});

describe('documents ajoutés par un patient', () => {
  const DOC = 'd0000000-0000-4000-8000-000000000001';
  const documentAdded = (id: string) => ({
    id,
    type: 'document.added',
    occurredAt: '2030-06-19T10:00:00Z',
    data: { documentId: DOC, patientId: PATIENT.id, category: 'lab_result', uploadedByRole: 'patient' },
  });

  it('médecin : alerte en direct avec le nom du patient et la catégorie (jamais le titre), lien vers le dossier', async () => {
    const { socket, user, router } = await setup(USERS.doctor);
    act(() => socket.fire('document.added', documentAdded('evt-d1')));
    const region = screen.getByLabelText('Alertes en direct');
    expect(await within(region).findByText('Nouveau document du patient')).toBeInTheDocument();
    expect(within(region).getByText('Amina El Amrani · Analyses')).toBeInTheDocument();
    await user.click(within(region).getByRole('link', { name: 'Voir le dossier' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patients/${PATIENT.id}`));
  });

  it('accueil : un patient ajoute un proche depuis l’application → alerte avec son nom, lien vers sa fiche', async () => {
    const { socket, user, router } = await setup(USERS.secretary);
    act(() =>
      socket.fire('family.member_added', {
        id: 'evt-f1',
        type: 'family.member_added',
        occurredAt: '2030-06-19T10:00:00Z',
        data: { patientId: PATIENT.id, guardianPatientId: DOC, linked: false },
      }),
    );
    const region = screen.getByLabelText('Alertes en direct');
    expect(await within(region).findByText('Proche ajouté depuis l’application')).toBeInTheDocument();
    expect(within(region).getByText('Amina El Amrani')).toBeInTheDocument();
    await user.click(within(region).getByRole('link', { name: 'Voir le dossier' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patients/${PATIENT.id}`));
  });

  it('cloche : la notification de document affiche sa catégorie et ouvre le dossier du patient', async () => {
    const { user, router } = renderApp('/file', {
      user: USERS.doctor,
      handlers: [
        ...handlers,
        http.get(api('/notifications/unread-count'), () => HttpResponse.json({ count: 1 })),
        http.get(api('/notifications'), () =>
          HttpResponse.json(
            page([
              notif(1, {
                kind: 'document_added_by_patient',
                doctorId: null,
                appointmentId: null,
                appointmentTypeId: null,
                startsAt: null,
                document: { id: DOC, category: 'prescription' },
              }),
            ]),
          ),
        ),
        http.post(api('/notifications/:id/read'), () => new HttpResponse(null, { status: 204 })),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Notifications, 1 non lue' }));
    const list = await screen.findByRole('list', { name: 'Historique des notifications' });
    expect(within(list).getByText('Nouveau document du patient')).toBeInTheDocument();
    await user.click(within(list).getByText('Amina El Amrani · Ordonnance'));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patients/${PATIENT.id}`));
  });
});
