import { renderRouter } from 'expo-router/testing-library';
import { ApiClient } from '@/lib/api';
import { setSocketFactory } from '@/lib/realtime';
import { setApiClientFactory } from '@/lib/session';
import { memoryTokenStore } from '@/lib/token-store';
import { type FakeApi, fakeApi, withSignedInDefaults } from './fake-api';
import { FakeSocket } from './fake-socket';

/** Dossier des routes, relatif à la racine du projet mobile (où Jest s'exécute). */
const APP_DIR = './src/app';

/**
 * Monte l'application RÉELLE (toutes les routes de src/app, navigation, gardes de session)
 * face à une API simulée. `refreshToken` simule une session déjà enregistrée sur le téléphone.
 */
export async function renderApp({ api = fakeApi(), refreshToken = null as string | null, initialUrl = '/' } = {}) {
  const store = memoryTokenStore(refreshToken);
  withSignedInDefaults(api);
  setApiClientFactory(() => new ApiClient(store, api.fetch));
  const socket = new FakeSocket();
  setSocketFactory(() => socket);
  const result = await renderRouter(APP_DIR, { initialUrl });
  return { ...result, api, store, socket };
}

export type { FakeApi };
