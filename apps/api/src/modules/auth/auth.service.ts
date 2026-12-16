/**
 * Logique d'authentification : inscription, connexion, rotation des refresh tokens, déconnexion.
 * Ne connaît ni HTTP (cookies posés par les routes) ni SQL (délégué aux repositories).
 */
import { randomUUID } from 'node:crypto';
import type { ChangePasswordRequest, LoginCodeChallenge, RegisterPatientRequest, UserDto, VerifyLoginCodeRequest } from '@cura/shared';
import { BusinessRuleError, ForbiddenError, NotFoundError, UnauthorizedError } from '../../common/errors';
import type { SessionRevocationStore } from '../../common/security/session-revocation';
import type { PasswordHasher } from '../../common/security/password-hasher';
import { type AccessTokenService, randomToken, sha256Hex } from '../../common/security/tokens';
import type { TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { PatientsRepository } from '../patients/patients.repository';
import type { RecordsRepository } from '../records/records.repository';
import { AccessNotActiveError, type PracticeAccessResolver } from '../team/practice-access';
import type { AuthRepository, UserRecord } from './auth.repository';
import type { LoginCodeService } from './login-code.service';

export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;
/** Fenêtre pendant laquelle un jeton tout juste tourné n'est pas considéré comme volé (2 onglets qui rafraîchissent ensemble). */
const ROTATION_GRACE_MS = 30_000;

export interface ClientContext {
  ip?: string;
  userAgent?: string;
  /** Cookie « ordinateur de confiance » (navigateur du cabinet). */
  deviceToken?: string;
}

/** Connexion : session ouverte, ou code à saisir (personnel). */
export type LoginOutcome = { kind: 'session'; session: Session } | { kind: 'code'; challenge: LoginCodeChallenge };

export interface Session {
  user: UserDto;
  accessToken: string;
  accessTokenTtlSeconds: number;
  refreshToken: string;
  refreshExpiresAt: Date;
  csrfToken: string;
}

interface AuthServiceDeps {
  tx: TransactionManager;
  auth: AuthRepository;
  patients: PatientsRepository;
  records: RecordsRepository;
  hasher: PasswordHasher;
  accessTokens: AccessTokenService;
  /** Droits effectifs (titulaire, remplaçant, stagiaire et leurs périodes). */
  access: PracticeAccessResolver;
  revocations: SessionRevocationStore;
  /** Double vérification du personnel (null : désactivée par configuration). */
  loginCodes: LoginCodeService | null;
  refreshTtlDays: number;
  logger: AppLogger;
}

const invalidCredentials = () => new UnauthorizedError('INVALID_CREDENTIALS', 'Email ou mot de passe incorrect');
const invalidRefresh = () => new UnauthorizedError('INVALID_REFRESH_TOKEN', 'Session expirée, veuillez vous reconnecter');

export function toUserDto(
  u: Pick<UserRecord, 'id' | 'email' | 'role' | 'patientId' | 'doctorId'> & Partial<Pick<UserRecord, 'firstName' | 'lastName' | 'mustChangePassword'>>,
): UserDto {
  return {
    id: u.id,
    email: u.email,
    role: u.role,
    patientId: u.patientId,
    doctorId: u.doctorId,
    ...(u.role !== 'patient' && u.firstName !== undefined ? { firstName: u.firstName, lastName: u.lastName ?? null } : {}),
    ...(u.mustChangePassword ? { mustChangePassword: true } : {}),
  };
}

export class AuthService {
  private dummyHash?: Promise<string>;

  constructor(private readonly deps: AuthServiceDeps) {}

  /** Inscription patient (app mobile) : dossier patient + compte, atomiquement. */
  async registerPatient(input: RegisterPatientRequest, ctx: ClientContext): Promise<Session> {
    const passwordHash = await this.deps.hasher.hash(input.password);
    const user = await this.deps.tx.run(async (db) => {
      // CIN déjà présent dans un dossier du cabinet : pas d'erreur (ce serait révéler qu'il existe),
      // le nouveau dossier est créé sans CIN et le secrétariat rapproche les deux.
      const cinOwner = input.nationalId ? await this.deps.patients.findIdByNationalId(input.nationalId, db) : null;
      const patient = await this.deps.patients.create(
        {
          firstName: input.firstName,
          lastName: input.lastName,
          birthDate: input.birthDate,
          sex: input.sex,
          phone: input.phone,
          email: input.email,
          nationalId: cinOwner ? undefined : input.nationalId,
        },
        db,
      );
      const user = await this.deps.auth.createUser({ email: input.email, passwordHash, role: 'patient', patientId: patient.id }, db);
      // Déjà venu au cabinet ? Proposé au secrétariat, jamais révélé à la personne qui s'inscrit.
      await this.deps.records.createAutoMatchRequests(patient.id, db);
      if (cinOwner) await this.deps.records.createMatchRequestTo(patient.id, cinOwner, db);
      return user;
    });
    this.deps.logger.info({ event: 'auth.registered', userId: user.id }, 'patient registered');
    return this.startSession(user, ctx);
  }

  /**
   * Connexion par email et mot de passe. Personnel : un code par email est ensuite demandé, sauf
   * sur un ordinateur de confiance. Application mobile (`native`) : réservée aux patients quand
   * la double vérification est active (le personnel passe par l'application cabinet).
   */
  async login(email: string, password: string, ctx: ClientContext, channel: 'web' | 'native' = 'web'): Promise<LoginOutcome> {
    const { auth, hasher, logger } = this.deps;
    const user = await auth.findUserByEmail(email);

    if (!user) {
      // Même coût de calcul qu'un vrai compte : on ne révèle pas quels emails existent.
      await hasher.verify(password, await this.getDummyHash());
      logger.info({ event: 'auth.login_failed', reason: 'unknown_email', ip: ctx.ip }, 'login failed');
      throw invalidCredentials();
    }

    // Verrou après 5 échecs. Sauf sur un ordinateur de confiance de ce compte : sinon n'importe qui
    // connaissant l'email (celui du médecin est public) bloquerait le cabinet en 5 essais, à répétition.
    // Le mot de passe y est toujours vérifié ; un seul échec pendant le verrou et ce poste perd sa
    // confiance : le verrou s'y applique alors comme ailleurs (pas d'essais illimités).
    const locked = user.lockedUntil !== null && user.lockedUntil > new Date();
    if (locked && !(await this.deps.loginCodes?.isTrusted(user.id, ctx.deviceToken))) {
      logger.warn({ event: 'auth.login_blocked', userId: user.id, ip: ctx.ip }, 'login attempt on locked account');
      throw new UnauthorizedError('ACCOUNT_LOCKED', `Compte temporairement verrouillé. Réessayez dans ${LOCK_MINUTES} minutes.`);
    }

    const valid = await hasher.verify(password, user.passwordHash);
    // Compte bloqué par le cabinet : la personne (mot de passe correct) sait pourquoi elle ne peut plus entrer.
    if (valid && user.blockedAt) {
      logger.info({ event: 'auth.login_failed', reason: 'blocked', userId: user.id, ip: ctx.ip }, 'login failed');
      throw new ForbiddenError(
        'Votre compte a été suspendu par le cabinet. Contactez le cabinet pour en savoir plus.',
        'ACCOUNT_BLOCKED',
      );
    }
    if (!valid || !user.isActive) {
      await auth.recordLoginFailure(user.id, MAX_FAILED_LOGINS, LOCK_MINUTES);
      if (locked) await this.deps.loginCodes?.forget(user.id, ctx.deviceToken);
      logger.info({ event: 'auth.login_failed', reason: valid ? 'inactive' : 'bad_password', userId: user.id, ip: ctx.ip }, 'login failed');
      throw invalidCredentials();
    }

    // Paramètres de hachage durcis depuis l'inscription ? On re-hache de façon transparente.
    const rehash = hasher.needsRehash(user.passwordHash) ? await hasher.hash(password) : undefined;
    await auth.recordLoginSuccess(user.id, rehash);

    const codes = this.deps.loginCodes;
    if (codes && user.role !== 'patient') {
      if (channel === 'native') {
        throw new ForbiddenError(
          'Compte du personnel : connectez-vous depuis l’application cabinet, dans le navigateur.',
          'STAFF_USE_CABINET_APP',
        );
      }
      // Remplaçant ou stagiaire hors période : refusé tout de suite, sans envoyer de code inutile.
      await this.deps.access.resolve(user);
      if (!(await codes.isTrusted(user.id, ctx.deviceToken))) {
        logger.info({ event: 'auth.login_password_ok', userId: user.id, role: user.role, ip: ctx.ip }, 'password ok, code required');
        return { kind: 'code', challenge: await codes.start(user, ctx.ip) };
      }
    }
    logger.info({ event: 'auth.login', userId: user.id, role: user.role, ip: ctx.ip }, 'login succeeded');
    return { kind: 'session', session: await this.startSession(user, ctx) };
  }

  /** Code reçu par email : ouvre la session ; garde l'ordinateur de confiance si demandé. */
  async verifyLoginCode(
    input: VerifyLoginCodeRequest,
    ctx: ClientContext,
  ): Promise<{ session: Session; trustedDevice: { token: string; expiresAt: Date } | null }> {
    const codes = this.deps.loginCodes;
    if (!codes) throw new UnauthorizedError('LOGIN_CODE_EXPIRED', 'Aucun code n’est attendu : reconnectez-vous.');
    const userId = await codes.verify(input.challengeId, input.code, ctx.ip);
    const user = await this.deps.auth.findUserById(userId);
    if (!user || !user.isActive || user.blockedAt) throw invalidCredentials();
    const trustedDevice = input.trustDevice ? await codes.trust(user.id, ctx.deviceToken, ctx.userAgent) : null;
    this.deps.logger.info({ event: 'auth.login', userId: user.id, role: user.role, ip: ctx.ip, trusted: Boolean(trustedDevice) }, 'login succeeded');
    return { session: await this.startSession(user, ctx), trustedDevice };
  }

  /** Renvoie un code pour la même connexion. */
  async resendLoginCode(challengeId: string): Promise<void> {
    const codes = this.deps.loginCodes;
    if (!codes) throw new UnauthorizedError('LOGIN_CODE_EXPIRED', 'Aucun code n’est attendu : reconnectez-vous.');
    await codes.resend(challengeId, async (userId) => {
      const user = await this.deps.auth.findUserById(userId);
      return user && user.isActive && !user.blockedAt ? user.email : null;
    });
  }

  /**
   * Rotation : chaque refresh token ne sert qu'UNE fois. Présenter un jeton déjà
   * tourné (hors fenêtre de grâce) = vol probable → toute la famille est révoquée.
   */
  async refresh(rawToken: string, ctx: ClientContext): Promise<Session> {
    const { tx, auth, logger } = this.deps;
    const tokenHash = sha256Hex(rawToken);

    const outcome = await tx.run(async (db) => {
      const token = await auth.findRefreshTokenForUpdate(tokenHash, db);
      if (!token) return { kind: 'invalid' as const };

      if (token.revokedAt) {
        const recentlyRotated =
          token.revokedReason === 'rotated' && Date.now() - token.revokedAt.getTime() < ROTATION_GRACE_MS;
        if (recentlyRotated) return { kind: 'invalid' as const };
        // La révocation doit être COMMITÉE : on ne lève pas d'erreur dans la transaction.
        await auth.revokeFamily(token.familyId, 'reuse_detected', db);
        return { kind: 'reused' as const, userId: token.userId };
      }
      if (token.expiresAt <= new Date()) return { kind: 'invalid' as const };

      const user = await auth.findUserById(token.userId, db);
      if (!user || !user.isActive) return { kind: 'invalid' as const };

      const next = await this.issueRefreshToken(user.id, token.familyId, ctx, db);
      await auth.revokeToken(token.id, 'rotated', next.id, db);
      return { kind: 'ok' as const, user, next, familyId: token.familyId };
    });

    if (outcome.kind === 'reused') {
      logger.warn({ event: 'auth.refresh_reuse_detected', userId: outcome.userId, ip: ctx.ip }, 'refresh token reuse detected · family revoked');
      throw invalidRefresh();
    }
    if (outcome.kind === 'invalid') throw invalidRefresh();

    try {
      return await this.buildSession(outcome.user, outcome.next.raw, outcome.next.expiresAt);
    } catch (err) {
      // Accès temporaire terminé : l'appareil est déconnecté, pas seulement refusé.
      if (err instanceof AccessNotActiveError) await auth.revokeFamily(outcome.familyId, 'access_ended');
      throw err;
    }
  }

  /**
   * Révoque toute la famille (l'appareil courant). Idempotent.
   * Les jetons d'accès déjà émis sont aussi refusés tout de suite (une copie volée ne sert plus) ;
   * les autres appareils du compte, eux, se rafraîchissent d'eux-mêmes et ne voient rien.
   */
  async logout(rawToken: string | undefined, userId?: string): Promise<void> {
    if (!rawToken) return;
    const family = await this.deps.auth.findFamilyByTokenHash(sha256Hex(rawToken));
    if (family) {
      await this.deps.auth.revokeFamily(family.familyId, 'logout');
      await this.deps.revocations.revokeIssuedBefore(family.userId, new Date()).catch((err: unknown) =>
        this.deps.logger.error({ err, userId: family.userId }, 'immediate session revocation failed (redis) · access token ends at expiry'),
      );
    }
    this.deps.logger.info({ event: 'auth.logout', userId: family?.userId ?? userId }, 'logout');
  }

  async me(userId: string): Promise<UserDto> {
    const user = await this.deps.auth.findUserById(userId);
    if (!user || !user.isActive) throw new NotFoundError('Utilisateur');
    const effective = await this.deps.access.resolve(user);
    return { ...toUserDto(user), access: effective.access };
  }

  /**
   * Changer son mot de passe (l'actuel ou le temporaire, puis le nouveau). Toutes les sessions sont
   * fermées (autres appareils compris), puis une nouvelle est ouverte pour cet appareil.
   */
  async changePassword(userId: string, input: ChangePasswordRequest, ctx: ClientContext): Promise<Session> {
    const { auth, hasher, logger } = this.deps;
    const user = await auth.findUserById(userId);
    if (!user || !user.isActive) throw new NotFoundError('Utilisateur');
    if (!(await hasher.verify(input.currentPassword, user.passwordHash))) {
      logger.info({ event: 'auth.password_change_failed', userId }, 'password change failed');
      throw new BusinessRuleError('WRONG_PASSWORD', 'Mot de passe actuel incorrect.');
    }
    const passwordHash = await hasher.hash(input.newPassword);
    await this.deps.tx.run(async (db) => {
      await auth.setPassword(userId, passwordHash, false, db);
      await auth.revokeAllForUser(userId, 'password_change', db);
    });
    await this.deps.revocations.revokeIssuedBefore(userId, new Date()).catch((err: unknown) =>
      logger.error({ err, userId }, 'immediate session revocation failed (redis) · other sessions end at token expiry'),
    );
    // Le nouveau jeton doit être émis APRÈS l'instant de révocation (comparaison à la milliseconde).
    await new Promise((r) => setTimeout(r, 2));
    logger.info({ event: 'auth.password_changed', userId, wasTemporary: user.mustChangePassword }, 'password changed');
    return this.startSession({ ...user, passwordHash, mustChangePassword: false }, ctx);
  }

  /** Ouvre une session (cookies posés par la route) pour un compte authentifié par un autre moyen (ex. invitation). */
  async startSession(user: UserRecord, ctx: ClientContext): Promise<Session> {
    const next = await this.issueRefreshToken(user.id, randomUUID(), ctx);
    return this.buildSession(user, next.raw, next.expiresAt);
  }

  private async issueRefreshToken(
    userId: string,
    familyId: string,
    ctx: ClientContext,
    db?: Parameters<AuthRepository['insertRefreshToken']>[1],
  ) {
    const raw = randomToken(32);
    const expiresAt = new Date(Date.now() + this.deps.refreshTtlDays * 86_400_000);
    const id = await this.deps.auth.insertRefreshToken(
      { userId, familyId, tokenHash: sha256Hex(raw), expiresAt, userAgent: ctx.userAgent, ip: ctx.ip },
      db,
    );
    return { id, raw, expiresAt };
  }

  private async buildSession(user: UserRecord, refreshToken: string, refreshExpiresAt: Date): Promise<Session> {
    const { accessTokens } = this.deps;
    // Remplaçant ou stagiaire hors période : refusé ici (403 ACCESS_NOT_ACTIVE, message daté).
    const effective = await this.deps.access.resolve(user);
    return {
      user: { ...toUserDto(user), access: effective.access },
      accessToken: accessTokens.sign({
        sub: user.id,
        role: user.role,
        pid: user.patientId,
        did: effective.did,
        ...(effective.rep ? { rep: true } : {}),
        ...(user.mustChangePassword ? { pwd: true } : {}),
        ...(effective.endsAt ? { end: effective.endsAt.getTime() } : {}),
      }),
      accessTokenTtlSeconds: accessTokens.ttlSeconds,
      refreshToken,
      refreshExpiresAt,
      csrfToken: randomToken(24),
    };
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= this.deps.hasher.hash(randomToken());
    return this.dummyHash;
  }
}
