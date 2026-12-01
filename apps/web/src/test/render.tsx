import type { UserDto } from '@cura/shared';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RequestHandler } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { routes } from '@/app/router';
import { ApiProvider, createQueryClient } from '@/lib/api/provider';
import { SocketFactoryContext } from '@/lib/realtime';
import { FakeSocket } from './fake-socket';
import { sessionHandlers } from './fixtures';
import { server } from './server';

/** jsdom fournit son propre AbortSignal, refusé par le fetch de Node : on ne le transmet pas en test. */
const testFetch: typeof fetch = (input, init) => fetch(input, { ...init, signal: undefined });

/**
 * Monte l'application RÉELLE (routes, gardes, coquille) sur `path`, avec une API simulée
 * et une connexion temps réel simulée (`socket`). `handlers` complètent ou remplacent ceux de la session.
 */
export function renderApp(path: string, { user = null, handlers = [] }: { user?: UserDto | null; handlers?: RequestHandler[] } = {}) {
  server.use(...handlers, ...sessionHandlers(user));
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const socket = new FakeSocket();
  const factory = () => socket;
  const utils = render(
    <ApiProvider queryClient={queryClient} fetchImpl={testFetch}>
      <SocketFactoryContext.Provider value={factory}>
        <RouterProvider router={router} />
      </SocketFactoryContext.Provider>
    </ApiProvider>,
  );
  return { ...utils, router, queryClient, socket, user: userEvent.setup() };
}
