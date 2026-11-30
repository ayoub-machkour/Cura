/**
 * Révocation immédiate des sessions d'un utilisateur (compte désactivé, dossier fusionné…).
 *
 * Un access token (JWT) reste valide jusqu'à son expiration (15 min). Pour couper l'accès
 * TOUT DE SUITE, on enregistre « jetons émis avant T invalides » pour cet utilisateur ;
 * chaque requête authentifiée le vérifie (≈ 1 ms, Redis). Un nouveau jeton (après refresh,
 * si le compte est encore autorisé) est émis après T et reste valide.
 *
 * Les instances de l'API sont prévenues par pub/sub Redis pour couper aussi les WebSockets.
 * Redis indisponible : vérification ignorée (journalisée) — la fenêtre d'exposition est alors
 * bornée par la durée de vie du jeton, et les refresh tokens sont révoqués en base.
 */
import type { Redis } from 'ioredis';

export interface SessionRevocationStore {
  /** Invalide tous les access tokens de l'utilisateur émis jusqu'à `at` inclus. */
  revokeIssuedBefore(userId: string, at: Date): Promise<void>;
  /** Instant (ms) de la dernière révocation, ou null. */
  revokedAt(userId: string): Promise<number | null>;
  /** Abonnement aux révocations (toutes instances). Retourne la fonction de désabonnement. */
  subscribe(listener: (userId: string) => void): Promise<() => Promise<void>>;
}

const key = (userId: string) => `session-revoked:${userId}`;

/**
 * Le jeton a-t-il été émis avant une révocation ? Indisponibilité de Redis → `false`
 * (accès maintenu, fenêtre bornée par l'expiration du jeton) et signalement via `onError`.
 */
export async function isSessionRevoked(
  store: SessionRevocationStore,
  userId: string,
  issuedAtMs: number,
  onError: (err: unknown) => void,
): Promise<boolean> {
  try {
    const revokedAt = await store.revokedAt(userId);
    return revokedAt !== null && issuedAtMs <= revokedAt;
  } catch (err) {
    onError(err);
    return false;
  }
}

export class RedisSessionRevocationStore implements SessionRevocationStore {
  /**
   * @param ttlMs durée de conservation : au-delà de la durée de vie d'un access token, l'entrée est inutile.
   * @param channel canal pub/sub (les canaux ne sont pas préfixés par ioredis : on inclut le préfixe).
   */
  constructor(
    private readonly redis: Redis,
    private readonly ttlMs: number,
    private readonly channel: string,
  ) {}

  async revokeIssuedBefore(userId: string, at: Date): Promise<void> {
    await this.redis.set(key(userId), String(at.getTime()), 'PX', this.ttlMs);
    await this.redis.publish(this.channel, userId);
  }

  async revokedAt(userId: string): Promise<number | null> {
    const value = await this.redis.get(key(userId));
    return value === null ? null : Number(value);
  }

  async subscribe(listener: (userId: string) => void): Promise<() => Promise<void>> {
    const subscriber = this.redis.duplicate();
    await subscriber.subscribe(this.channel);
    subscriber.on('message', (channel, userId) => {
      if (channel === this.channel) listener(userId);
    });
    return async () => {
      await subscriber.quit().catch(() => undefined);
    };
  }
}
