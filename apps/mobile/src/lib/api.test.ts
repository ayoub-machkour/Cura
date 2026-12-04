import { fakeApi, nativeSession, PATIENT_USER } from '@/test/fake-api';
import { ApiClient, ApiError, REQUEST_TIMEOUT_MS } from './api';
import { memoryTokenStore } from './token-store';

describe('session de l’application', () => {
  it('connexion : jeton de renouvellement au coffre, jeton d’accès en mémoire, envoyé en Bearer', async () => {
    const api = fakeApi()
      .on('POST /auth/native/login', { body: nativeSession(1) })
      .on('GET /appointments/me', { body: { data: [] } });
    const store = memoryTokenStore();
    const client = new ApiClient(store, api.fetch);

    expect(await client.login('amina@mail.ma', 'secret')).toEqual(PATIENT_USER);
    expect(store.value).toBe(nativeSession(1).refreshToken);
    await client.get('/appointments/me');
    expect(api.calls.at(-1)!.headers.authorization).toBe('Bearer access-1');
  });

  it('démarrage : reprend la session enregistrée (renouvellement puis profil)', async () => {
    const api = fakeApi()
      .on('POST /auth/native/refresh', ({ body }) => {
        expect(body).toEqual({ refreshToken: 'saved-refresh-token-0001' });
        return { body: nativeSession(2) };
      })
      .on('GET /auth/me', { body: PATIENT_USER });
    const store = memoryTokenStore('saved-refresh-token-0001');
    const user = await new ApiClient(store, api.fetch).restore();
    expect(user).toEqual(PATIENT_USER);
    expect(store.value).toBe(nativeSession(2).refreshToken); // rotation enregistrée
  });

  it('démarrage sans session enregistrée : aucune requête', async () => {
    const api = fakeApi();
    expect(await new ApiClient(memoryTokenStore(), api.fetch).restore()).toBeNull();
    expect(api.calls).toHaveLength(0);
  });

  it('jeton d’accès expiré : UN seul renouvellement pour plusieurs requêtes simultanées, puis rejeu', async () => {
    let refreshes = 0;
    const api = fakeApi()
      .on('POST /auth/native/login', { body: nativeSession(1) })
      .on('POST /auth/native/refresh', () => {
        refreshes++;
        return { body: nativeSession(2) };
      })
      .on('GET /appointments/me', ({ headers }) =>
        headers.authorization === 'Bearer access-2'
          ? { body: { ok: true } }
          : { status: 401, body: { code: 'UNAUTHENTICATED', message: '' } },
      );
    const client = new ApiClient(memoryTokenStore(), api.fetch);
    await client.login('amina@mail.ma', 'secret');
    const results = await Promise.all([client.get('/appointments/me'), client.get('/appointments/me'), client.get('/appointments/me')]);
    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(refreshes).toBe(1);
  });

  it('jeton révoqué (401 au renouvellement) : session terminée, coffre vidé, écran de connexion', async () => {
    const api = fakeApi()
      .on('POST /auth/native/login', { body: nativeSession(1) })
      .on('POST /auth/native/refresh', { status: 401, body: { code: 'INVALID_REFRESH_TOKEN', message: 'Session expirée' } })
      .on('GET /appointments/me', { status: 401, body: { code: 'UNAUTHENTICATED', message: 'Session expirée' } });
    const store = memoryTokenStore();
    const client = new ApiClient(store, api.fetch);
    const sessions: unknown[] = [];
    client.onSessionChange((u) => sessions.push(u));
    await client.login('amina@mail.ma', 'secret');

    await expect(client.get('/appointments/me')).rejects.toMatchObject({ status: 401 });
    expect(store.value).toBeNull();
    expect(sessions).toEqual([PATIENT_USER, null]);
  });

  it('serveur indisponible pendant le renouvellement : la session est CONSERVÉE (réessai possible)', async () => {
    const api = fakeApi().on('POST /auth/native/refresh', { status: 503, body: { code: 'UNAVAILABLE', message: '' } });
    const store = memoryTokenStore('saved-refresh-token-0001');
    expect(await new ApiClient(store, api.fetch).restore()).toBeNull();
    expect(store.value).toBe('saved-refresh-token-0001');
  });

  it('pas de réseau : erreur claire, la session enregistrée est conservée', async () => {
    const offline = (async () => {
      throw new TypeError('Network request failed');
    }) as typeof fetch;
    const store = memoryTokenStore('saved-refresh-token-0001');
    const client = new ApiClient(store, offline);
    expect(await client.restore()).toBeNull();
    expect(store.value).toBe('saved-refresh-token-0001');
    await expect(client.get('/public/doctors')).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      message: expect.stringContaining('Vérifiez votre connexion'),
    });
  });

  it('serveur qui ne répond jamais (pare-feu) : abandon après le délai, erreur claire au lieu d’attendre sans fin', async () => {
    jest.useFakeTimers();
    try {
      const silent = ((_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        })) as typeof fetch;
      const pending = new ApiClient(memoryTokenStore(), silent).get('/public/doctors');
      const check = expect(pending).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
      jest.advanceTimersByTime(REQUEST_TIMEOUT_MS);
      await check;
    } finally {
      jest.useRealTimers();
    }
  });

  it('déconnexion : déconnecté localement même si le serveur est injoignable', async () => {
    const api = fakeApi()
      .on('POST /auth/native/login', { body: nativeSession(1) })
      .on('POST /auth/native/logout', () => {
        throw new TypeError('Network request failed');
      });
    const store = memoryTokenStore();
    const client = new ApiClient(store, api.fetch);
    await client.login('amina@mail.ma', 'secret');
    await client.logout();
    expect(store.value).toBeNull();
    expect(client.token).toBeNull();
  });

  it('erreurs de l’API : code, message et erreurs par champ', async () => {
    const api = fakeApi().on('POST /auth/native/register', {
      status: 400,
      body: { code: 'VALIDATION_ERROR', message: 'Requête invalide', details: [{ path: 'phone', message: 'Numéro invalide' }] },
    });
    const err = await new ApiClient(memoryTokenStore(), api.fetch).register({}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).fieldErrors).toEqual({ phone: 'Numéro invalide' });
  });
});
