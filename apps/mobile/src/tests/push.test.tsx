import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import * as Notifications from 'expo-notifications';
import { Alert, Linking, Platform } from 'react-native';
import { fakeApi, nativeSession, PATIENT_USER } from '@/test/fake-api';
import { renderApp } from '@/test/render';

jest.setTimeout(30_000);

// Version installée avec un projet EAS (pas Expo Go) : les rappels push sont disponibles.
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { executionEnvironment: 'standalone', expoConfig: { extra: { eas: { projectId: 'b3f1c2d4-0000-4000-8000-000000000001' } } } },
  ExecutionEnvironment: { Bare: 'bare', Standalone: 'standalone', StoreClient: 'storeClient' },
}));
const N = Notifications as jest.Mocked<typeof Notifications>;
const signedIn = () =>
  fakeApi()
    .on('POST /auth/native/refresh', { body: nativeSession(2) })
    .on('GET /auth/me', { body: PATIENT_USER });

/** Session ouverte, puis onglet Profil (la garde de session ouvre d'abord l'accueil). */
async function openProfile(api: ReturnType<typeof signedIn>) {
  const user = userEvent.setup();
  await renderApp({ api, refreshToken: 'saved-refresh-token-0001' });
  await user.press(await screen.findByRole('button', { name: /^Profil, tab/ }));
  return user;
}

beforeEach(() => {
  jest.clearAllMocks();
  Platform.OS = 'android';
});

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
  it('« Le médecin vous appelle » : l’appui ouvre l’accueil, sans action sur le rendez-vous', async () => {
    const api = signedIn().on('PUT /me/push-tokens', { status: 204 });
    await renderApp({ api, refreshToken: 'saved-refresh-token-0001', initialUrl: '/profil' });
    await screen.findAllByText(/Amina/);
    await act(async () =>
      respond({
        actionIdentifier: Notifications.DEFAULT_ACTION_IDENTIFIER,
        notification: { request: { identifier: 'n-called', content: { data: { type: 'appointment_called', appointmentId: APPT } } } },
      }),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: /^Accueil, tab/, selected: true })).toBeOnTheScreen());
    expect(api.calls.some((c) => c.route.includes(APPT))).toBe(false);
  });

  it('« Confirmer ma présence » depuis la notification : confirmé, message, retour aux rendez-vous', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const api = signedIn().on('PUT /me/push-tokens', { status: 204 }).on('POST /appointments/:id/confirm', { body: {} });
    await renderApp({ api, refreshToken: 'saved-refresh-token-0001', initialUrl: '/profil' });
    await screen.findAllByText(/Amina/);

    await act(async () => respond(reminderTap('confirm')));
    await waitFor(() => expect(api.calls.some((c) => c.route === `POST /appointments/${APPT}/confirm`)).toBe(true));
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Présence confirmée', 'Merci, le cabinet est prévenu.'));
    // La même réponse relue (nouveau rendu) n'est pas traitée deux fois.
    await act(async () => respond(reminderTap('confirm')));
    expect(api.calls.filter((c) => c.route.endsWith('/confirm'))).toHaveLength(1);
  });

  it('profil : rappels bloqués dans les réglages → explication et accès aux réglages', async () => {
    N.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false } as never);
    const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    const user = await openProfile(signedIn());
    expect(await screen.findByText(/bloquées sur ce téléphone/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Ouvrir les réglages' }));
    expect(settings).toHaveBeenCalled();
  });

  it('profil : refusé à la connexion (Android redemande une fois) → « Activer les rappels », appareil enregistré', async () => {
    // Demande automatique à la connexion : refusée ; la seconde, depuis le Profil : acceptée.
    let granted = false;
    N.getPermissionsAsync.mockImplementation(async () => ({ granted, canAskAgain: !granted }) as never);
    N.requestPermissionsAsync
      .mockImplementationOnce(async () => ({ granted: false, canAskAgain: true }) as never)
      .mockImplementationOnce(async () => {
        granted = true;
        return { granted: true } as never;
      });
    const api = signedIn().on('PUT /me/push-tokens', { status: 204 });
    const user = await openProfile(api);
    await user.press(await screen.findByRole('button', { name: 'Activer les rappels' }));
    expect(await screen.findByText('Activés')).toBeOnTheScreen();
    expect(api.calls.filter((c) => c.route === 'PUT /me/push-tokens').at(-1)?.body).toEqual({
      token: 'ExponentPushToken[test-device-0001]',
      platform: 'android',
    });
  });

  it('profil : enregistrement impossible (Firebase non configuré) → explication visible, pas un bouton muet', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    N.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true } as never);
    N.requestPermissionsAsync.mockResolvedValue({ granted: true } as never);
    N.getExpoPushTokenAsync.mockRejectedValue(new Error('Default FirebaseApp is not initialized'));
    const user = await openProfile(signedIn());
    await user.press(await screen.findByRole('button', { name: 'Activer les rappels' }));
    expect(await screen.findByText(/pas encore disponibles sur cette version/)).toBeOnTheScreen();
  });
});
