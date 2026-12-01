import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { server } from '@/test/server';
import { ApiClient, ApiError, buildUrl, readCookie } from './client';

const url = (path: string) => `*/api/v1${path}`;

describe('ApiClient', () => {
  it('envoie le jeton CSRF sur les requêtes qui modifient, jamais sur les lectures', async () => {
    document.cookie = 'cura_csrf=abc123; path=/';
    const seen: Record<string, string | null> = {};
    server.use(
      http.get(url('/patients'), ({ request }) => {
        seen.get = request.headers.get('x-csrf-token');
        return HttpResponse.json({ data: [] });
      }),
      http.post(url('/patients'), ({ request }) => {
        seen.post = request.headers.get('x-csrf-token');
        return HttpResponse.json({ id: 'p1' }, { status: 201 });
      }),
    );
    const api = new ApiClient();
    await api.get('/patients');
    await api.post('/patients', { firstName: 'Amina' });
    expect(seen).toEqual({ get: null, post: 'abc123' });
  });

  it('transforme une erreur API en ApiError avec code, message et erreurs par champ', async () => {
    server.use(
      http.post(url('/patients'), () =>
        HttpResponse.json(
          {
            code: 'VALIDATION_ERROR',
            message: 'Requête invalide',
            requestId: 'req-1',
            details: [{ path: 'phone', message: 'Numéro invalide' }],
          },
          { status: 400 },
        ),
      ),
    );
    const err = await new ApiClient().post('/patients', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', requestId: 'req-1' });
    expect((err as ApiError).fieldErrors).toEqual({ phone: 'Numéro invalide' });
  });

  it('erreur serveur sans corps JSON → message générique, sans détail technique', async () => {
    server.use(http.get(url('/queue'), () => new HttpResponse('<html>Bad gateway</html>', { status: 502 })));
    await expect(new ApiClient().get('/queue')).rejects.toMatchObject({
      status: 502,
      message: 'Erreur du serveur. Réessayez dans un instant.',
    });
  });

  it('serveur injoignable → NETWORK_ERROR explicite', async () => {
    server.use(http.get(url('/queue'), () => HttpResponse.error()));
    await expect(new ApiClient().get('/queue')).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });

  it('204 → undefined', async () => {
    server.use(http.post(url('/auth/logout'), () => new HttpResponse(null, { status: 204 })));
    await expect(new ApiClient().post('/auth/logout')).resolves.toBeUndefined();
  });

  describe('session expirée', () => {
    it('rafraîchit UNE fois pour plusieurs requêtes simultanées, puis les rejoue', async () => {
      let refreshes = 0;
      let valid = false;
      server.use(
        http.post(url('/auth/refresh'), () => {
          refreshes++;
          valid = true;
          return HttpResponse.json({ user: {}, csrfToken: 'x' });
        }),
        http.get(url('/queue'), () =>
          valid ? HttpResponse.json({ ok: true }) : HttpResponse.json({ code: 'UNAUTHENTICATED', message: '' }, { status: 401 }),
        ),
      );
      const api = new ApiClient();
      const results = await Promise.all([api.get('/queue'), api.get('/queue'), api.get('/queue')]);
      expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
      expect(refreshes).toBe(1);
    });

    it('rafraîchissement refusé → session terminée (callback) et erreur 401', async () => {
      const expired = vi.fn();
      server.use(
        http.post(url('/auth/refresh'), () =>
          HttpResponse.json({ code: 'INVALID_REFRESH_TOKEN', message: 'Session expirée' }, { status: 401 }),
        ),
        http.get(url('/queue'), () => HttpResponse.json({ code: 'UNAUTHENTICATED', message: 'Non authentifié' }, { status: 401 })),
      );
      await expect(new ApiClient(undefined, expired).get('/queue')).rejects.toMatchObject({ status: 401 });
      expect(expired).toHaveBeenCalledOnce();
    });

    it('un 401 au login est une réponse normale : pas de rafraîchissement', async () => {
      const refresh = vi.fn(() => HttpResponse.json({}));
      server.use(
        http.post(url('/auth/refresh'), refresh),
        http.post(url('/auth/login'), () =>
          HttpResponse.json({ code: 'INVALID_CREDENTIALS', message: 'Identifiants invalides' }, { status: 401 }),
        ),
      );
      await expect(new ApiClient().post('/auth/login', {})).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
      expect(refresh).not.toHaveBeenCalled();
    });
  });
});

describe('utilitaires', () => {
  it('buildUrl ignore les paramètres vides et encode les valeurs', () => {
    expect(buildUrl('/patients', { q: 'el amrani', cursor: undefined, limit: 20, empty: '' })).toBe(
      '/api/v1/patients?q=el+amrani&limit=20',
    );
  });

  it('readCookie lit la bonne valeur', () => {
    expect(readCookie('cura_csrf', 'a=1; cura_csrf=tok%3D; b=2')).toBe('tok=');
    expect(readCookie('missing', 'a=1')).toBeNull();
  });
});
