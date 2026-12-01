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

// Pages chargées à la demande : la première transformation par Vite peut prendre quelques secondes.
configure({ asyncUtilTimeout: 8_000 });

// Toute requête non simulée fait échouer le test : aucun appel réseau réel.
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  cleanup();
  document.cookie.split(';').forEach((c) => {
    document.cookie = `${c.split('=')[0]!.trim()}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  });
});
afterAll(() => server.close());
