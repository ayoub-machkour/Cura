/**
 * API simulée pour les tests : on déclare des réponses par « MÉTHODE /chemin » et on inspecte
 * les requêtes reçues. Toute requête non prévue fait échouer le test.
 */
type Handler = (req: {
  body: unknown;
  headers: Record<string, string>;
  query: URLSearchParams;
}) => { status?: number; body?: unknown } | Promise<{ status?: number; body?: unknown }>;

export interface FakeApi {
  fetch: typeof fetch;
  on(route: string, handler: Handler | { status?: number; body?: unknown }): FakeApi;
  /** Réponse par défaut : seulement si le test n'a rien déclaré pour cette route. */
  orElse(route: string, handler: Handler | { status?: number; body?: unknown }): FakeApi;
  calls: { route: string; body: unknown; headers: Record<string, string> }[];
}

export function fakeApi(): FakeApi {
  const routes = new Map<string, Handler>();
  const calls: FakeApi['calls'] = [];
  const api: FakeApi = {
    calls,
    on(route, handler) {
      routes.set(route, typeof handler === 'function' ? handler : () => handler);
      return api;
    },
    orElse(route, handler) {
      return routes.has(route) ? api : api.on(route, handler);
    },
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.pathname.replace(/^\/api\/v1/, '');
      const route = `${init?.method ?? 'GET'} ${path}`;
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ route, body, headers });
      // Correspondance exacte, sinon avec des segments variables (« :id »).
      const handler =
        routes.get(route) ??
        [...routes.entries()].find(([pattern]) => new RegExp(`^${pattern.replace(/:[^/]+/g, '[^/]+')}$`).test(route))?.[1];
      if (!handler) throw new Error(`Requête non prévue dans le test : ${route}`);
      const res = await handler({ body, headers, query: url.searchParams });
      const status = res.status ?? 200;
      return new Response(res.body === undefined || status === 204 ? null : JSON.stringify(res.body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch,
  };
  return api;
}

export const PATIENT_USER = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  email: 'amina@mail.ma',
  role: 'patient' as const,
  patientId: 'bbbbbbbb-0000-4000-8000-000000000001',
  doctorId: null,
};

export const nativeSession = (n: number) => ({
  user: PATIENT_USER,
  accessToken: `access-${n}`,
  accessTokenExpiresAt: '2030-01-01T00:15:00.000Z',
  refreshToken: `refresh-${n}-${'x'.repeat(20)}`,
  refreshTokenExpiresAt: '2030-01-31T00:00:00.000Z',
});

export const PATIENT_RECORD = {
  id: PATIENT_USER.patientId,
  firstName: 'Amina',
  lastName: 'El Amrani',
  birthDate: '1990-04-12',
  sex: 'F' as const,
  phone: '+212612345678',
  email: 'amina@mail.ma',
  nationalId: 'AB123456',
  createdAt: '2030-01-01T00:00:00Z',
};

const emptyPage = { data: [], page: { limit: 50, nextCursor: null, hasMore: false } };

/** Réponses par défaut de l'espace connecté (accueil) : dossier, rendez-vous, famille, médecins. */
export function withSignedInDefaults(api: FakeApi): FakeApi {
  return api
    .orElse('GET /patients/me', { body: PATIENT_RECORD })
    .orElse('GET /appointments/me', { body: emptyPage })
    .orElse('GET /me/family', { body: { data: [] } })
    .orElse('GET /public/doctors', { body: emptyPage })
    .orElse('GET /notifications/unread-count', { body: { count: 0 } })
    .orElse('GET /notifications', { body: emptyPage })
    .orElse('GET /me/account-deletion', { body: { pending: null } })
    .orElse('PUT /me/locale', { status: 204 });
}
