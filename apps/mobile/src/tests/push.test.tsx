import { act, screen, waitFor } from '@testing-library/react-native';
import * as Notifications from 'expo-notifications';
import { Alert } from 'react-native';
import { fakeApi, nativeSession, PATIENT_USER } from '@/test/fake-api';
import { renderApp } from '@/test/render';

jest.setTimeout(30_000);

const APPT = 'a0000000-0000-4000-8000-000000000001';
const respond = (Notifications as unknown as { __respond: (r: unknown) => void }).__respond;
const reminderTap = (actionIdentifier: string) => ({
  actionIdentifier,
  notification: {
    request: {
      identifier: `n-${actionIdentifier}`,
      content: { data: { type: 'appointment_reminder', appointmentId: APPT, kind: 'two_hours_before', canConfirm: true } },
    },
  },
});

describe('rappel push', () => {
  it('« Confirmer ma présence » depuis la notification : confirmé, message, retour aux rendez-vous', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const api = fakeApi()
      .on('POST /auth/native/refresh', { body: nativeSession(2) })
      .on('GET /auth/me', { body: PATIENT_USER })
      .on('POST /appointments/:id/confirm', { body: {} });
    await renderApp({ api, refreshToken: 'saved-refresh-token-0001', initialUrl: '/profil' });
    await screen.findAllByText(/Amina/);

    await act(async () => respond(reminderTap('confirm')));
    await waitFor(() => expect(api.calls.some((c) => c.route === `POST /appointments/${APPT}/confirm`)).toBe(true));
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Présence confirmée', 'Merci, le cabinet est prévenu.'));
    // La même réponse relue (nouveau rendu) n'est pas traitée deux fois.
    await act(async () => respond(reminderTap('confirm')));
    expect(api.calls.filter((c) => c.route.endsWith('/confirm'))).toHaveLength(1);
  });
});
