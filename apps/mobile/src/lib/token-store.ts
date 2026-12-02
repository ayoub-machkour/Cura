import * as SecureStore from 'expo-secure-store';

/**
 * Stockage du jeton de renouvellement dans le coffre du système (Keystore Android, Keychain iOS).
 * Le jeton d'accès (15 min) ne quitte jamais la mémoire.
 */
export interface TokenStore {
  getRefreshToken(): Promise<string | null>;
  setRefreshToken(token: string): Promise<void>;
  clear(): Promise<void>;
}

const KEY = 'cura.refreshToken';

export const secureTokenStore: TokenStore = {
  getRefreshToken: () => SecureStore.getItemAsync(KEY),
  // Lisible uniquement téléphone déverrouillé, et jamais restauré sur un autre appareil.
  setRefreshToken: (token) => SecureStore.setItemAsync(KEY, token, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
  clear: () => SecureStore.deleteItemAsync(KEY),
};

/** Stockage en mémoire (tests). */
export function memoryTokenStore(initial: string | null = null): TokenStore & { value: string | null } {
  const store = {
    value: initial,
    getRefreshToken: async () => store.value,
    setRefreshToken: async (t: string) => {
      store.value = t;
    },
    clear: async () => {
      store.value = null;
    },
  };
  return store;
}
