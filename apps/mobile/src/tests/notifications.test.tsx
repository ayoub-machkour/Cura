import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import { fakeApi, nativeSession, PATIENT_USER } from '@/test/fake-api';
import { renderApp } from '@/test/render';

jest.setTimeout(30_000);

const DOCTOR = {
  id: '11111111-1111-4111-8111-111111111111',
  firstName: 'Karim',
  lastName: 'Benali',
  specialty: 'Médecine générale',
  timezone: 'UTC',
};
const page = <T,>(data: T[], nextCursor: string | null = null) => ({ data, page: { limit: 20, nextCursor, hasMore: nextCursor !== null } });

const notif = (id: number, over: Record<string, unknown> = {}) => ({
  id: String(id),
  kind: 'booked_by_cabinet',
  createdAt: new Date(Date.now() - id * 60_000).toISOString(),
  read: false,
  patient: { id: PATIENT_USER.patientId, firstName: 'Amina', lastName: 'El Amrani' },
  doctorId: DOCTOR.id,
  appointmentId: 'c0000000-0000-4000-8000-000000000001',
  appointmentTypeId: '33333333-3333-4333-8333-333333333333',
  startsAt: '2030-06-20T09:00:00.000Z',
  document: null,
  medicalDocument: null,
  consultationId: null,
  charge: null,
  payment: null,
  ...over,
});

function signedIn(state: { unread: number; reads: string[]; readAll: number }) {
  return fakeApi()
    .on('POST /auth/native/refresh', { body: nativeSession(2) })
    .on('GET /auth/me', { body: PATIENT_USER })
    .on('GET /public/doctors', { body: page([DOCTOR]) })
    .on('GET /notifications/unread-count', () => ({ body: { count: state.unread } }))
    .on('GET /notifications', ({ query }) =>
      query.get('cursor')
        ? { body: page([notif(3, { kind: 'cancelled_by_cabinet', read: true })]) }
        : {
            body: page(
              [
                notif(1, {
                  kind: 'follow_up_scheduled',
                  patient: { id: 'bbbbbbbb-0000-4000-8000-000000000009', firstName: 'Yasmine', lastName: 'El Amrani' },
                }),
                notif(2, { read: true }),
              ],
              'next',
            ),
          },
    )
    .on('POST /notifications/:id/read', () => {
      state.unread = Math.max(0, state.unread - 1);
      return { status: 204 };
    })
    .on('POST /notifications/read-all', () => {
      state.readAll++;
      state.unread = 0;
      return { status: 204 };
    });
}

describe('notifications', () => {
  it('pastille sur l’onglet ; historique du plus récent au plus ancien, pour moi ou un proche ; « Voir plus »', async () => {
    const state = { unread: 1, reads: [], readAll: 0 };
    const user = userEvent.setup();
    await renderApp({ api: signedIn(state), refreshToken: 'saved-refresh-token-0001' });

    await user.press(await screen.findByRole('button', { name: 'Notifications, 1 non lue' }));
    expect(await screen.findByText('Rendez-vous de contrôle fixé par le médecin')).toBeOnTheScreen();
    expect(screen.getByText(/^Pour Yasmine · .*20 juin 2030 à 09:00 · Dr Benali$/)).toBeOnTheScreen();
    expect(screen.getByText(/^Pour vous · /)).toBeOnTheScreen();
    expect(screen.getByText('il y a 1 min')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /^Non lue\. Rendez-vous de contrôle/ })).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Voir plus' }));
    expect(await screen.findByText('Rendez-vous annulé par le cabinet')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Voir plus' })).not.toBeOnTheScreen();
  });

  it('toucher une notification : marquée lue, retour à mes rendez-vous', async () => {
    const state = { unread: 1, reads: [], readAll: 0 };
    const user = userEvent.setup();
    const { api } = await renderApp({ api: signedIn(state), refreshToken: 'saved-refresh-token-0001' });

    await user.press(await screen.findByRole('button', { name: 'Notifications, 1 non lue' }));
    await user.press(await screen.findByRole('button', { name: /^Non lue\. Rendez-vous de contrôle/ }));
    await waitFor(() => expect(api.calls.map((c) => c.route)).toContain('POST /notifications/1/read'));
    expect(await screen.findByText('Bonjour Amina')).toBeOnTheScreen();
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeOnTheScreen();
  });

  it('« Tout marquer comme lu »', async () => {
    const state = { unread: 150, reads: [], readAll: 0 };
    const user = userEvent.setup();
    await renderApp({ api: signedIn(state), refreshToken: 'saved-refresh-token-0001' });

    await user.press(await screen.findByRole('button', { name: 'Notifications, 99+ non lues' }));
    expect(await screen.findByText('99+ non lues.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Tout marquer comme lu' }));
    expect(await screen.findByText('Tout est lu.')).toBeOnTheScreen();
    expect(state.readAll).toBe(1);
    expect(screen.queryByRole('button', { name: 'Tout marquer comme lu' })).not.toBeOnTheScreen();
  });

  it('le cabinet agit sur un rendez-vous : la pastille se met à jour en direct', async () => {
    const state = { unread: 0, reads: [], readAll: 0 };
    const { socket } = await renderApp({ api: signedIn(state), refreshToken: 'saved-refresh-token-0001' });
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeOnTheScreen();

    state.unread = 2;
    await act(async () => socket.fire('appointment.cancelled', { id: 'e1', type: 'appointment.cancelled', data: {} }));
    expect(await screen.findByRole('button', { name: 'Notifications, 2 non lues' })).toBeOnTheScreen();
  });

  it('application ouverte : alerte en direct quand le cabinet agit ; rien pour ses propres actions ; toucher ouvre les notifications', async () => {
    const state = { unread: 0, reads: [], readAll: 0 };
    const user = userEvent.setup();
    const { socket } = await renderApp({ api: signedIn(state), refreshToken: 'saved-refresh-token-0001' });
    await screen.findByText('Bonjour Amina');
    const event = (id: string, actor: 'patient' | 'cabinet') => ({
      id,
      type: 'appointment.cancelled',
      occurredAt: '2030-06-19T10:00:00Z',
      data: { ...notif(0), patientId: PATIENT_USER.patientId, slotId: 'a0000000-0000-4000-8000-000000000001', status: 'cancelled', actor },
    });

    await act(async () => socket.fire('appointment.cancelled', event('e-self', 'patient')));
    expect(screen.queryByRole('alert')).toBeNull();

    await act(async () => socket.fire('appointment.cancelled', event('e-cab', 'cabinet')));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Rendez-vous annulé par le cabinet/);
    expect(alert).toHaveTextContent(/Pour vous · .*20 juin 2030 à 09:00 · Dr Benali/);
    await user.press(alert);
    expect(await screen.findByText('Tout est lu.')).toBeOnTheScreen();
  });

  it('le médecin ajoute un document : alerte en direct (catégorie, jamais le titre) ; pastille à jour', async () => {
    const state = { unread: 0, reads: [], readAll: 0 };
    const { socket } = await renderApp({ api: signedIn(state), refreshToken: 'saved-refresh-token-0001' });
    await screen.findByText('Bonjour Amina');
    state.unread = 1;
    const added = (id: string, uploadedByRole: 'patient' | 'doctor') => ({
      id,
      type: 'document.added',
      occurredAt: '2030-06-19T10:00:00Z',
      data: {
        documentId: 'd0000000-0000-4000-8000-000000000001',
        patientId: PATIENT_USER.patientId,
        category: 'prescription',
        uploadedByRole,
      },
    });
    // Son propre dépôt : pas d'alerte.
    await act(async () => socket.fire('document.added', added('d-self', 'patient')));
    expect(screen.queryByRole('alert')).toBeNull();

    await act(async () => socket.fire('document.added', added('d-doc', 'doctor')));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Nouveau document de votre médecin/);
    expect(alert).toHaveTextContent(/Pour vous · Ordonnance/);
    expect(await screen.findByRole('button', { name: 'Notifications, 1 non lue' })).toBeOnTheScreen();
  });

  it('le médecin a rédigé une ordonnance ou le résumé de la consultation : notification claire, sans contenu médical', async () => {
    const api = signedIn({ unread: 2, reads: [], readAll: 0 }).on('GET /notifications', {
      body: page([
        notif(1, {
          kind: 'medical_document_written',
          appointmentId: null,
          appointmentTypeId: null,
          startsAt: null,
          medicalDocument: { id: 'dddddddd-0000-4000-8000-000000000001', kind: 'prescription' },
        }),
        notif(2, {
          kind: 'visit_summary_written',
          appointmentId: null,
          appointmentTypeId: null,
          startsAt: null,
          consultationId: 'eeeeeeee-0000-4000-8000-000000000001',
        }),
      ]),
    });
    const user = userEvent.setup();
    await renderApp({ api, refreshToken: 'saved-refresh-token-0001' });
    await user.press(await screen.findByRole('button', { name: 'Notifications, 2 non lues' }));
    expect(await screen.findByText('Votre médecin vous a rédigé un document')).toBeOnTheScreen();
    expect(screen.getByText('Pour vous · Ordonnance · Dr Benali')).toBeOnTheScreen();
    expect(screen.getByText('Résumé de votre consultation')).toBeOnTheScreen();
    expect(screen.getByText('Pour vous · Dr Benali')).toBeOnTheScreen();
  });

  it('règlement reçu : merci, montant reçu et reste à régler', async () => {
    const api = signedIn({ unread: 2, reads: [], readAll: 0 }).on('GET /notifications', {
      body: page([
        notif(1, {
          kind: 'payment_received',
          appointmentId: null,
          appointmentTypeId: null,
          startsAt: null,
          payment: { amountCents: 10000, remainingCents: 0 },
        }),
        notif(2, {
          kind: 'payment_received',
          appointmentId: null,
          appointmentTypeId: null,
          startsAt: null,
          payment: { amountCents: 15000, remainingCents: 10000 },
        }),
      ]),
    });
    const user = userEvent.setup();
    await renderApp({ api, refreshToken: 'saved-refresh-token-0001' });
    await user.press(await screen.findByRole('button', { name: 'Notifications, 2 non lues' }));
    expect(await screen.findAllByText('Merci pour votre règlement')).toHaveLength(2);
    expect(screen.getByText(/^Pour vous · Reçu 150,00\sMAD · Reste à régler 100,00\sMAD · Dr Benali$/)).toBeOnTheScreen();
    expect(screen.getByText(/^Pour vous · Reçu 100,00\sMAD · Tout est réglé · Dr Benali$/)).toBeOnTheScreen();
  });

  it('aucune notification : message clair', async () => {
    const user = userEvent.setup();
    const api = fakeApi()
      .on('POST /auth/native/refresh', { body: nativeSession(2) })
      .on('GET /auth/me', { body: PATIENT_USER });
    await renderApp({ api, refreshToken: 'saved-refresh-token-0001' });
    await user.press(await screen.findByRole('button', { name: 'Notifications' }));
    expect(await screen.findByText('Aucune notification')).toBeOnTheScreen();
    expect(screen.getByText('Tout est lu.')).toBeOnTheScreen();
  });
});
