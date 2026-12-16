import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createSigner, createVerifier } from 'fast-jwt';
import { z } from 'zod';
import { USER_ROLES } from '@cura/shared';

/** Jeton opaque cryptographiquement aléatoire (refresh token, CSRF, hold…). */
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

/** Empreinte stockée en base à la place du jeton lui-même. */
export const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex');

/** Comparaison à temps constant (évite les attaques temporelles). */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** Identité portée par l'access token. */
export const AuthPrincipal = z.object({
  sub: z.uuid(),
  role: z.enum(USER_ROLES),
  pid: z.uuid().nullable(), // patient lié
  did: z.uuid().nullable(), // agenda sur lequel le compte agit (titulaire pour un remplaçant)
  rep: z.boolean().optional(), // remplaçant : pas de gestion des tarifs ni de l'équipe
  pwd: z.boolean().optional(), // mot de passe temporaire : seul le changement de mot de passe est permis
  end: z.number().int().optional(), // remplaçant / stagiaire : fin de la période d'accès (ms), jeton refusé au-delà
});
export type AuthPrincipal = z.infer<typeof AuthPrincipal>;

export interface AccessTokenConfig {
  secret: string;
  issuer: string;
  audience: string;
  ttlSeconds: number;
}

/**
 * Access token JWT HS256 de courte durée (15 min par défaut).
 * Algorithme FIXÉ à la vérification : pas d'attaque `alg: none` / confusion d'algorithme.
 */
export class AccessTokenService {
  private readonly signer;
  private readonly verifier;

  constructor(private readonly config: AccessTokenConfig) {
    this.signer = createSigner({
      key: config.secret,
      algorithm: 'HS256',
      iss: config.issuer,
      aud: config.audience,
      expiresIn: config.ttlSeconds * 1000,
    });
    this.verifier = createVerifier({
      key: config.secret,
      algorithms: ['HS256'],
      allowedIss: config.issuer,
      allowedAud: config.audience,
      cache: 1000,
    });
  }

  get ttlSeconds(): number {
    return this.config.ttlSeconds;
  }

  sign(principal: AuthPrincipal): string {
    // `ims` : instant d'émission à la milliseconde (iat n'a qu'une précision à la seconde),
    // nécessaire pour comparer précisément à un instant de révocation.
    return this.signer({ ...principal, ims: Date.now() });
  }

  /** Retourne null si le jeton est invalide, expiré, ou si son contenu ne respecte pas le schéma. */
  verify(token: string): AuthPrincipal | null {
    return this.verifySession(token)?.principal ?? null;
  }

  /** Comme `verify`, avec les dates d'émission et d'expiration (révocation, connexions longues). */
  verifySession(token: string): { principal: AuthPrincipal; expiresAt: Date; issuedAtMs: number } | null {
    if (!token) return null;
    try {
      const payload = this.verifier(token) as Record<string, unknown>;
      const parsed = AuthPrincipal.safeParse(payload);
      if (!parsed.success || typeof payload.exp !== 'number' || typeof payload.iat !== 'number') return null;
      const issuedAtMs = typeof payload.ims === 'number' ? payload.ims : payload.iat * 1000;
      // Période d'accès finie (passée de date, sans action du titulaire) : refusé tout de suite,
      // pas seulement à l'expiration du jeton. Le rafraîchissement donne ensuite le message daté.
      const end = parsed.data.end;
      if (end !== undefined && Date.now() >= end) return null;
      const expiresAtMs = Math.min(payload.exp * 1000, end ?? Infinity);
      return { principal: parsed.data, expiresAt: new Date(expiresAtMs), issuedAtMs };
    } catch {
      return null;
    }
  }
}
