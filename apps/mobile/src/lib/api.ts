/**
 * Client de l'API pour l'application mobile.
 *
 * - Jeton d'accès en mémoire, envoyé en `Authorization: Bearer` (aucun cookie, donc pas de CSRF).
 * - Jeton de renouvellement dans le coffre sécurisé ; renouvellement UNIQUE partagé par toutes les
 *   requêtes en cours (rotation côté API : deux renouvellements parallèles déconnecteraient l'appareil).
 * - Session impossible à prolonger → `onSessionEnded` (retour à l'écran de connexion).
 */
import type { ErrorResponse, NativeSessionResponse, UserDto } from '@cura/shared';
import { API_BASE } from './config';
import type { TokenStore } from './token-store';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly body: unknown = undefined,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  get fieldErrors(): Record<string, string> {
    const details = (this.body as ErrorResponse | undefined)?.details;
    if (!Array.isArray(details)) return {};
    const out: Record<string, string> = {};
    for (const d of details as { path?: string; message?: string }[]) if (d.path && d.message && !(d.path in out)) out[d.path] = d.message;
    return out;
  }
}

export type Query = Record<string, string | number | boolean | null | undefined>;

export const NETWORK_ERROR_MESSAGE = 'Connexion impossible. Vérifiez votre connexion Internet puis réessayez.';

/** Délai maximal d'une requête (hors envoi de fichiers) avant d'afficher « Connexion impossible ». */
export const REQUEST_TIMEOUT_MS = 20_000;

export function buildUrl(path: string, query?: Query): string {
  const qs = Object.entries(query ?? {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  return `${API_BASE}${path}${qs ? `?${qs}` : ''}`;
}

export class ApiClient {
  private accessToken: string | null = null;
  private refreshing: Promise<boolean> | null = null;
  private listeners = new Set<(user: UserDto | null) => void>();

  constructor(
    private readonly store: TokenStore,
    private readonly fetchImpl: typeof fetch = (...a) => fetch(...a),
  ) {}

  /** Notifié à chaque ouverture / fin de session. */
  onSessionChange(listener: (user: UserDto | null) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get token(): string | null {
    return this.accessToken;
  }

  // --- Session ------------------------------------------------------------------

  login(email: string, password: string) {
    return this.open('/auth/native/login', { email, password });
  }
  register(body: unknown) {
    return this.open('/auth/native/register', body);
  }
  claim(body: unknown) {
    return this.open('/auth/native/claim', body);
  }

  /** Au démarrage : reprend la session enregistrée sur le téléphone, s'il y en a une. */
  async restore(): Promise<UserDto | null> {
    if (!(await this.store.getRefreshToken())) return null;
    if (!(await this.refresh())) return null;
    return this.request<UserDto>('GET', '/auth/me');
  }

  /** Renouvellement unique, partagé par les requêtes concurrentes. */
  refresh(): Promise<boolean> {
    this.refreshing ??= this.doRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  async logout(): Promise<void> {
    const refreshToken = await this.store.getRefreshToken();
    await this.end();
    // Révocation côté serveur « au mieux » : même hors ligne, l'appareil est déconnecté localement.
    if (refreshToken) await this.send('POST', '/auth/native/logout', { body: { refreshToken } }).catch(() => undefined);
  }

  // --- Requêtes -----------------------------------------------------------------

  get<T>(path: string, query?: Query): Promise<T> {
    return this.request<T>('GET', path, undefined, query);
  }
  post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('POST', path, body);
  }
  put<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('PUT', path, body);
  }
  patch<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('PATCH', path, body);
  }
  delete<T>(path: string): Promise<T> {
    return this.request<T>('DELETE', path);
  }

  async request<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
    let res = await this.send(method, path, { body, query, auth: true });
    if (res.status === 401 && this.accessToken !== null) {
      if (await this.refresh()) res = await this.send(method, path, { body, query, auth: true });
    }
    return this.parse<T>(res);
  }

  /**
   * Transfert de fichier fait hors de fetch (envoi depuis le disque, téléchargement) : même session
   * (jeton ajouté, renouvelé une fois s'il a expiré) et mêmes erreurs que les autres requêtes.
   */
  async transfer<T>(
    path: string,
    query: Query | undefined,
    run: (url: string, headers: Record<string, string>) => Promise<{ status: number; body?: string }>,
  ): Promise<T> {
    const attempt = async () => {
      try {
        return await run(buildUrl(path, query), this.accessToken ? { authorization: `Bearer ${this.accessToken}` } : {});
      } catch {
        throw new ApiError(0, 'NETWORK_ERROR', NETWORK_ERROR_MESSAGE);
      }
    };
    let res = await attempt();
    if (res.status === 401 && this.accessToken !== null && (await this.refresh())) res = await attempt();
    const empty = res.status === 204 || !res.body;
    return this.parse<T>(new Response(empty ? null : res.body, { status: res.status }));
  }

  // --- Interne ------------------------------------------------------------------

  private async open(path: string, body: unknown): Promise<UserDto> {
    const session = await this.parse<NativeSessionResponse>(await this.send('POST', path, { body }));
    await this.store.setRefreshToken(session.refreshToken);
    this.accessToken = session.accessToken;
    this.emit(session.user);
    return session.user;
  }

  private async doRefresh(): Promise<boolean> {
    const refreshToken = await this.store.getRefreshToken();
    if (!refreshToken) return false;
    let res: Response;
    try {
      res = await this.send('POST', '/auth/native/refresh', { body: { refreshToken } });
    } catch {
      return false; // hors ligne : on garde le jeton enregistré pour réessayer plus tard
    }
    if (res.status === 401) {
      // Jeton expiré, révoqué ou volé : la session est terminée.
      await this.end();
      return false;
    }
    // Serveur surchargé ou indisponible (429, 5xx) : passager, on garde la session pour réessayer.
    if (!res.ok) return false;
    const session = (await res.json()) as NativeSessionResponse;
    await this.store.setRefreshToken(session.refreshToken);
    this.accessToken = session.accessToken;
    return true;
  }

  private async end(): Promise<void> {
    this.accessToken = null;
    await this.store.clear();
    this.emit(null);
  }

  private emit(user: UserDto | null) {
    for (const l of this.listeners) l(user);
  }

  private async send(method: string, path: string, opts: { body?: unknown; query?: Query; auth?: boolean }): Promise<Response> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (opts.auth && this.accessToken) headers.authorization = `Bearer ${this.accessToken}`;
    // Serveur injoignable (pare-feu, mauvais réseau) : sans délai, la requête attendrait sans fin.
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
    try {
      return await this.fetchImpl(buildUrl(path, opts.query), {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: abort.signal,
      });
    } catch {
      throw new ApiError(0, 'NETWORK_ERROR', NETWORK_ERROR_MESSAGE);
    } finally {
      clearTimeout(timer);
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
      err?.message ??
        (res.status >= 500 ? 'Le service est momentanément indisponible. Réessayez dans un instant.' : 'La demande a échoué.'),
      body,
    );
  }
}
