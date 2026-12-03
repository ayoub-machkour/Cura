import '@testing-library/jest-dom/vitest';
import '@/lib/zod-locale';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { server } from './server';

/*
 * jsdom remplace AbortSignal, mais Request reste celui de Node, qui refuse ce signal « étranger ».
 * React Router construit une Request à chaque navigation : on retire le signal, en test uniquement.
 */
const NodeRequest = globalThis.Request;
globalThis.Request = class extends NodeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input, init && { ...init, signal: undefined });
  }
} as typeof Request;

/*
 * Node 26 expose un localStorage expérimental (inactif sans fichier) qui masque celui de jsdom :
 * on fournit un stockage en mémoire, remis à zéro entre les tests.
 */
if (!globalThis.localStorage) {
  const data = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
}

/* jsdom ne fournit pas Blob.arrayBuffer() (présent dans tous les navigateurs) : lu via FileReader. */
if (typeof Blob.prototype.arrayBuffer !== 'function') {
  Blob.prototype.arrayBuffer = function arrayBuffer(this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error ?? new Error('lecture impossible'));
      reader.readAsArrayBuffer(this);
    });
  };
}

// Pages chargées à la demande : la première transformation par Vite peut prendre quelques secondes.
configure({ asyncUtilTimeout: 8_000 });

// Toute requête non simulée fait échouer le test : aucun appel réseau réel.
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  localStorage.clear();
  cleanup();
  document.cookie.split(';').forEach((c) => {
    document.cookie = `${c.split('=')[0]!.trim()}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  });
});
afterAll(() => server.close());
