import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { fakeApi, nativeSession } from '@/test/fake-api';
import { ApiClient } from './api';
import { memoryTokenStore } from './token-store';
import { handlePushResponse, registerPushDevice, unregisterPushDevice } from './push';

// Version installée (standalone) avec un projet EAS ; modifiable test par test (Expo Go).
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { executionEnvironment: 'standalone', expoConfig: { extra: { eas: { projectId: 'b3f1c2d4-0000-4000-8000-000000000001' } } } },
  ExecutionEnvironment: { Bare: 'bare', Standalone: 'standalone', StoreClient: 'storeClient' },
}));
const mockConstants = jest.requireMock<{ default: { executionEnvironment: string } }>('expo-constants').default;

const N = Notifications as jest.Mocked<typeof Notifications>;
const TOKEN = 'ExponentPushToken[test-device-0001]';
const APPT = 'a0000000-0000-4000-8000-000000000001';

async function client() {
  const fake = fakeApi()
    .on('POST /auth/native/login', { body: nativeSession(1) })
    .on('PUT /me/push-tokens', { status: 204 })
    .on('POST /me/push-tokens/unregister', { status: 204 })
    .on('POST /appointments/:id/confirm', { body: {} });
  const api = new ApiClient(memoryTokenStore(), fake.fetch);
  await api.login('amina@mail.ma', 'mot-de-passe-solide');
  return { fake, api };
}

const response = (actionIdentifier: string, data: object) =>
  ({
    actionIdentifier,
    notification: { request: { identifier: 'n1', content: { data } } },
  }) as unknown as Notifications.NotificationResponse;
const reminder = { type: 'appointment_reminder', appointmentId: APPT, kind: 'day_before', canConfirm: true };

beforeEach(() => {
  jest.clearAllMocks();
  mockConstants.executionEnvironment = 'standalone';
  Platform.OS = 'android';
});

describe('enregistrement de l’appareil', () => {
  it('autorisation accordée : canal Android créé AVANT le jeton, appareil enregistré, retiré à la déconnexion', async () => {
    N.getPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: true } as never);
    N.requestPermissionsAsync.mockResolvedValueOnce({ granted: true } as never);
    const { fake, api } = await client();
    expect(await registerPushDevice(api)).toBe('registered');
    expect(N.setNotificationChannelAsync).toHaveBeenCalledWith('reminders', expect.objectContaining({ name: 'Rappels de rendez-vous' }));
    expect(N.setNotificationChannelAsync.mock.invocationCallOrder[0]).toBeLessThan(N.getExpoPushTokenAsync.mock.invocationCallOrder[0]!);
    expect(N.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: 'b3f1c2d4-0000-4000-8000-000000000001' });
    expect(fake.calls.find((c) => c.route === 'PUT /me/push-tokens')?.body).toEqual({ token: TOKEN, platform: 'android' });

    await unregisterPushDevice(api);
    expect(fake.calls.find((c) => c.route === 'POST /me/push-tokens/unregister')?.body).toEqual({ token: TOKEN });
  });

  it('refusée (ou refusée définitivement) : rien n’est envoyé à l’API, on ne redemande pas', async () => {
    N.getPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: false } as never);
    const { fake, api } = await client();
    expect(await registerPushDevice(api)).toBe('denied');
    expect(N.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(fake.calls.some((c) => c.route.includes('push-tokens'))).toBe(false);
  });

  it('Expo Go (pas de notifications distantes) : ignoré sans rien demander', async () => {
    mockConstants.executionEnvironment = 'storeClient';
    const { api } = await client();
    expect(await registerPushDevice(api)).toBe('unavailable');
    expect(N.getPermissionsAsync).not.toHaveBeenCalled();
  });
});

describe('réponse à une notification de rappel', () => {
  it('« Confirmer ma présence » : confirme le rendez-vous ; simple appui : ouvre les rendez-vous', async () => {
    const { fake, api } = await client();
    expect(await handlePushResponse(api, response('confirm', reminder))).toEqual({ kind: 'confirmed' });
    expect(fake.calls.some((c) => c.route === `POST /appointments/${APPT}/confirm`)).toBe(true);
    expect(await handlePushResponse(api, response(Notifications.DEFAULT_ACTION_IDENTIFIER, reminder))).toEqual({ kind: 'open' });
  });

  it('rendez-vous déjà confirmé ou données inconnues : aucune action', async () => {
    const { fake, api } = await client();
    expect(await handlePushResponse(api, response('confirm', { ...reminder, canConfirm: false }))).toEqual({ kind: 'open' });
    expect(await handlePushResponse(api, response('confirm', { type: 'autre' }))).toEqual({ kind: 'ignored' });
    expect(fake.calls.some((c) => c.route.includes('confirm'))).toBe(false);
  });

  it('document rédigé ou résumé de consultation : ouvre la rubrique Santé de la personne concernée', async () => {
    const { api } = await client();
    const patientId = 'bbbbbbbb-0000-4000-8000-000000000001';
    expect(await handlePushResponse(api, response(Notifications.DEFAULT_ACTION_IDENTIFIER, { type: 'care_notice', patientId }))).toEqual({
      kind: 'health',
      patientId,
    });
  });
});
