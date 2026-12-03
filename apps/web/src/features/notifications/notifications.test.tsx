import type { UserDto } from '@cura/shared';
import { act, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, DOCTOR, page, USERS } from '@/test/fixtures';
import { renderApp } from '@/test/render';
import { playChime } from './chime';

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

const booked = (id: string, source: 'mobile' | 'desk' = 'mobile') => ({
  id,
  type: 'appointment.booked',
  occurredAt: '2030-06-19T10:00:00Z',
  data: {
    id: 'c0000000-0000-4000-8000-000000000001',
    doctorId: DOCTOR.id,
    patientId: PATIENT.id,
    appointmentTypeId: TYPE.id,
    slotId: 'a0000000-0000-4000-8000-000000000001',
    startsAt: '2030-06-20T09:30:00.000Z',
    endsAt: '2030-06-20T10:00:00.000Z',
    status: 'scheduled',
    source,
    version: 1,
  },
});

const cancelled = (id: string, cancelledBy: 'patient' | 'cabinet') => {
  const event = booked(id);
  return {
    ...event,
    type: 'appointment.cancelled',
    data: { ...event.data, status: 'cancelled', previousStatus: 'confirmed', cancelledBy },
  };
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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(playChime).mockClear();
});

describe('notifications de réservation', () => {
  it('un patient réserve depuis l’application → alerte avec son nom, la date et le soin ; lien vers l’agenda du jour', async () => {
    const { socket, user, router } = await setup();
    act(() => socket.fire('appointment.booked', booked('evt-1')));

    const region = screen.getByLabelText('Notifications');
    expect(await within(region).findByText('Nouveau rendez-vous en ligne')).toBeInTheDocument();
    expect(within(region).getByText(/Amina El Amrani · .*20 juin 2030 à 09:30 · Consultation/)).toBeInTheDocument();

    await user.click(within(region).getByRole('link', { name: 'Voir dans l’agenda' }));
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/agenda?jour=2030-06-20'));
    expect(within(region).queryByText('Nouveau rendez-vous en ligne')).not.toBeInTheDocument();
  });

  it('réservation saisie à l’accueil : pas d’alerte (on ne se notifie pas soi-même) ; même événement reçu deux fois : une seule alerte', async () => {
    const { socket } = await setup();
    act(() => socket.fire('appointment.booked', booked('evt-desk', 'desk')));
    act(() => socket.fire('appointment.booked', booked('evt-2')));
    act(() => socket.fire('appointment.booked', booked('evt-2')));
    const region = screen.getByLabelText('Notifications');
    await within(region).findByText('Nouveau rendez-vous en ligne');
    await new Promise((r) => setTimeout(r, 50));
    expect(within(region).getAllByText('Nouveau rendez-vous en ligne')).toHaveLength(1);
  });

  it('désactivées depuis la cloche : plus aucune alerte, réglage mémorisé sur le poste', async () => {
    const { socket, user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Notifications activées' }));
    await user.click(await screen.findByRole('switch', { name: 'Alertes dans l’application' }));
    expect(screen.getByRole('button', { name: 'Notifications désactivées' })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(`cura.notifications.${USERS.secretary.id}`)!)).toMatchObject({ enabled: false });

    act(() => socket.fire('appointment.booked', booked('evt-3')));
    await new Promise((r) => setTimeout(r, 50));
    expect(within(screen.getByLabelText('Notifications')).queryByText('Nouveau rendez-vous en ligne')).not.toBeInTheDocument();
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
    await user.click(screen.getByRole('button', { name: 'Notifications activées' }));
    await user.click(await screen.findByRole('switch', { name: /Notifications de Windows/ }));
    expect(FakeNotification.requestPermission).toHaveBeenCalledOnce();
    expect(screen.getByRole('switch', { name: /Notifications de Windows/ })).toHaveAttribute('aria-checked', 'true');

    // Onglet affiché : l'alerte à l'écran suffit.
    act(() => socket.fire('appointment.booked', booked('evt-4')));
    await within(screen.getByLabelText('Notifications')).findByText(/Amina El Amrani/);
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
    const region = screen.getByLabelText('Notifications');
    expect(await within(region).findByText('Rendez-vous annulé par le patient')).toBeInTheDocument();
    expect(within(region).getByText(/Amina El Amrani · .*20 juin 2030 à 09:30/)).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(within(region).getAllByRole('status')).toHaveLength(1);
    expect(playChime).toHaveBeenCalledExactlyOnceWith('cancelled');
  });

  it('son : joué à chaque alerte, coupé depuis la cloche (aperçu quand on le réactive)', async () => {
    const { socket, user } = await setup();
    act(() => socket.fire('appointment.booked', booked('evt-s1')));
    await within(screen.getByLabelText('Notifications')).findByText('Nouveau rendez-vous en ligne');
    expect(playChime).toHaveBeenCalledExactlyOnceWith('booked');

    await user.click(screen.getByRole('button', { name: 'Notifications activées' }));
    await user.click(await screen.findByRole('switch', { name: 'Son' }));
    expect(JSON.parse(localStorage.getItem(`cura.notifications.${USERS.secretary.id}`)!)).toMatchObject({ sound: false });
    act(() => socket.fire('appointment.booked', booked('evt-s2')));
    await waitFor(() => expect(within(screen.getByLabelText('Notifications')).getAllByRole('status')).toHaveLength(2));
    expect(playChime).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('switch', { name: 'Son' }));
    expect(playChime).toHaveBeenCalledTimes(2);
  });

  it('médecin : reçoit aussi les alertes de son agenda', async () => {
    const { socket } = await setup(USERS.doctor);
    act(() => socket.fire('appointment.booked', booked('evt-6')));
    expect(await within(screen.getByLabelText('Notifications')).findByText('Nouveau rendez-vous en ligne')).toBeInTheDocument();
  });
});
