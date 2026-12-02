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
