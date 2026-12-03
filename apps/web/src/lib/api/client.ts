/**
 * Client HTTP de l'API Cura.
 *
 * - Session par cookies httpOnly (le JavaScript ne voit jamais les jetons).
 * - CSRF « double-submit » : le cookie lisible `cura_csrf` est recopié dans `x-csrf-token`
 *   sur toute requête qui modifie quelque chose.
 * - Jeton d'accès expiré (401) : UN SEUL rafraîchissement partagé par toutes les requêtes
 *   en vol, puis rejeu. Si le rafraîchissement échoue, la session est terminée.
 */
import type { ErrorResponse } from '@cura/shared';

export const API_BASE = '/api/v1';
const CSRF_COOKIE = 'cura_csrf';
const CSRF_HEADER = 'x-csrf-token';
/** Routes pour lesquelles un 401 est une réponse normale, pas une session expirée. */
const NO_REFRESH = ['/auth/login', '/auth/refresh', '/auth/register', '/auth/logout'];

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Corps complet (ex. alternatives d'un 409 SLOT_UNAVAILABLE). */
    readonly body: unknown = undefined,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** Erreurs de validation renvoyées par l'API, par champ. */
  get fieldErrors(): Record<string, string> {
    const details = (this.body as ErrorResponse | undefined)?.details;
    if (!Array.isArray(details)) return {};
    const out: Record<string, string> = {};
    for (const d of details as { path?: string; message?: string }[]) {
      if (d.path && d.message && !(d.path in out)) out[d.path] = d.message;
    }
    return out;
  }
}

export type Query = Record<string, string | number | boolean | null | undefined>;

export interface RequestOptions {
  query?: Query;
  body?: unknown;
  /** Fichier envoyé brut (Content-Type = son format), à la place d'un corps JSON. */
  file?: Blob;
  signal?: AbortSignal;
}

export function readCookie(name: string, cookies = typeof document === 'undefined' ? '' : document.cookie): string | null {
  for (const part of cookies.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

export function buildUrl(path: string, query?: Query): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  }
  const qs = params.toString();
  return `${API_BASE}${path}${qs ? `?${qs}` : ''}`;
}

const NETWORK_ERROR = new ApiError(0, 'NETWORK_ERROR', 'Serveur injoignable. Vérifiez la connexion puis réessayez.');

export class ApiClient {
  private refreshing: Promise<boolean> | null = null;

  constructor(
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
    /** Appelé quand la session ne peut pas être prolongée (redirection vers la connexion). */
    private readonly onSessionExpired: () => void = () => undefined,
  ) {}

  get<T>(path: string, query?: Query, signal?: AbortSignal): Promise<T> {
    return this.request<T>('GET', path, { query, signal });
  }
  post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('POST', path, { body });
  }
  put<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('PUT', path, { body });
  }
  patch<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('PATCH', path, { body });
  }
  delete<T>(path: string): Promise<T> {
    return this.request<T>('DELETE', path, {});
  }
  /** Dépôt d'un fichier brut, ses informations dans la query string. */
  upload<T>(path: string, query: Query, file: Blob): Promise<T> {
    return this.request<T>('POST', path, { query, file });
  }

  /** Téléchargement d'un fichier (session et rafraîchissement comme les autres requêtes). */
  async download(path: string, signal?: AbortSignal): Promise<Blob> {
    const res = await this.authorized('GET', path, { signal });
    if (!res.ok) return this.parse<never>(res);
    return res.blob();
  }

  async request<T>(method: string, path: string, opts: RequestOptions): Promise<T> {
    return this.parse<T>(await this.authorized(method, path, opts));
  }

  private async authorized(method: string, path: string, opts: RequestOptions): Promise<Response> {
    const res = await this.send(method, path, opts);
    if (res.status === 401 && !NO_REFRESH.includes(path)) {
      if (await this.refresh()) return this.send(method, path, opts);
      this.onSessionExpired();
    }
    return res;
  }

  /** Rafraîchissement unique, partagé par les requêtes concurrentes. */
  refresh(): Promise<boolean> {
    this.refreshing ??= this.send('POST', '/auth/refresh', {})
      .then((r) => r.ok)
      .catch(() => false)
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }

  private async send(method: string, path: string, opts: RequestOptions): Promise<Response> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (opts.file) headers['content-type'] = opts.file.type;
    else if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (method !== 'GET') {
      const csrf = readCookie(CSRF_COOKIE);
      if (csrf) headers[CSRF_HEADER] = csrf;
    }
    try {
      return await this.fetchImpl(buildUrl(path, opts.query), {
        method,
        headers,
        credentials: 'same-origin',
        // Fichier : envoyé en octets (30 Mo au plus), identique dans tous les navigateurs.
        body: opts.file ? await opts.file.arrayBuffer() : opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: opts.signal,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      throw NETWORK_ERROR;
    }
  }

  private async parse<T>(res: Response): Promise<T> {
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }
    if (res.ok) return body as T;
    const err = body as Partial<ErrorResponse> | undefined;
    throw new ApiError(
      res.status,
      err?.code ?? `HTTP_${res.status}`,
      err?.message ?? (res.status >= 500 ? 'Erreur du serveur. Réessayez dans un instant.' : 'La requête a échoué.'),
      body,
      err?.requestId,
    );
  }
}
