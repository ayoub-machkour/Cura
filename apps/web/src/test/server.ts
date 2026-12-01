import { setupServer } from 'msw/node';

/** Faux serveur API pour les tests : chaque test déclare ses réponses avec `server.use(...)`. */
export const server = setupServer();
