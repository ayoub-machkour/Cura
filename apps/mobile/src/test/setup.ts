/**
 * Préparation des tests. Les matchers de Testing Library (toBeOnTheScreen…) sont enregistrés
 * automatiquement par @testing-library/react-native.
 *
 * Aucun appel réseau réel : chaque test fournit son propre `fetch` simulé (voir test/fake-api.ts).
 */
// Modules natifs : doubles fournis par les bibliothèques elles-mêmes (pas de téléphone en test).
jest.mock('react-native-keyboard-controller', () => require('react-native-keyboard-controller/jest'));
// Identifiants aléatoires : le module natif n'existe pas en test, on utilise celui de Node.
jest.mock('expo-crypto', () => ({ randomUUID: () => require('node:crypto').randomUUID() }));
// Écran de lancement natif : rien à afficher en test.
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn(async () => true),
  hide: jest.fn(),
  hideAsync: jest.fn(async () => undefined),
  setOptions: jest.fn(),
}));
// Notifications : pas de module natif en test. Double contrôlable : `__respond(response)` simule
// l'appui sur une notification (vu par useLastNotificationResponse, comme sur le téléphone).
jest.mock('expo-notifications', () => {
  const { useSyncExternalStore } = require('react');
  let last: unknown = null;
  const listeners = new Set<() => void>();
  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  };
  return {
    AndroidImportance: { HIGH: 6, MAX: 7 },
    DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
    setNotificationHandler: jest.fn(),
    setNotificationChannelAsync: jest.fn(async () => null),
    // Comme Android : une catégorie sans action est refusée.
    setNotificationCategoryAsync: jest.fn(async (_id: string, actions: unknown[]) => {
      if (actions.length === 0) throw new Error('Invalid arguments provided for notification category. Must provide at least one action.');
      return {};
    }),
    getPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: true, status: 'undetermined' })),
    requestPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: false, status: 'denied' })),
    getExpoPushTokenAsync: jest.fn(async () => ({ type: 'expo', data: 'ExponentPushToken[test-device-0001]' })),
    clearLastNotificationResponseAsync: jest.fn(async () => {
      last = null;
    }),
    useLastNotificationResponse: () => useSyncExternalStore(subscribe, () => last),
    __respond: (response: unknown) => {
      last = response;
      listeners.forEach((l) => l());
    },
  };
});
