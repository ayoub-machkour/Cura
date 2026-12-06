/**
 * Gestion des comptes par l'administrateur. Cas typique : une secrétaire quitte le cabinet.
 * La désactivation coupe l'accès IMMÉDIATEMENT : sessions fermées sur tous les appareils,
 * jetons en cours invalidés, connexions temps réel coupées.
 */
import { z } from 'zod';
import type { AccountDto, ListAccountsQuery, Locale, Page } from '@cura/shared';
import { STAFF_ROLES } from '@cura/shared';
import type { Clock } from '../../common/clock';
import { BusinessRuleError, NotFoundError } from '../../common/errors';
import { decodeCursor, toPage } from '../../common/pagination';
import type { SessionRevocationStore } from '../../common/security/session-revocation';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { AccountRecord, UsersRepository } from './users.repository';

const EmailIdCursor = z.tuple([z.string().max(254), z.uuid()]);

const toDto = (a: AccountRecord): AccountDto => ({
  id: a.id,
  email: a.email,
  role: a.role,
  patientId: a.patientId,
  doctorId: a.doctorId,
  firstName: a.firstName,
  lastName: a.lastName,
  isActive: a.isActive,
  lastLoginAt: a.lastLoginAt?.toISOString() ?? null,
  createdAt: a.createdAt.toISOString(),
});

interface Deps {
  tx: TransactionManager;
  users: UsersRepository;
  revocations: SessionRevocationStore;
  clock: Clock;
  logger: AppLogger;
}

export class UsersService {
  constructor(private readonly deps: Deps) {}

  /** Langue choisie dans l'application (tout compte, pour lui-même). Idempotent. */
  async setLocale(principal: AuthPrincipal, locale: Locale): Promise<void> {
    await this.deps.users.setLocale(principal.sub, locale);
  }

  async list(query: ListAccountsQuery): Promise<Page<AccountDto>> {
    const rows = await this.deps.users.list({
      roles: query.role ? [query.role] : [...STAFF_ROLES],
      limit: query.limit,
      after: decodeCursor(query.cursor, EmailIdCursor),
    });
    return toPage(rows, query.limit, toDto, (r) => [r.email, r.id]);
  }

  async deactivate(userId: string, actor: AuthPrincipal): Promise<AccountDto> {
    if (userId === actor.sub) {
      throw new BusinessRuleError('CANNOT_DEACTIVATE_SELF', 'Vous ne pouvez pas désactiver votre propre compte.');
    }
    const { tx, users, revocations, clock, logger } = this.deps;
    const { account, sessions } = await tx.run(async (db) => {
      const updated = await users.setActive(userId, false, db);
      if (!updated) throw new NotFoundError('Compte');
      return { account: updated, sessions: await users.revokeAllRefreshTokens(userId, db) };
    });
    // Après COMMIT : les jetons déjà émis deviennent invalides et les WebSockets sont coupés.
    await this.revokeQuietly(revocations, userId, clock.now());
    logger.warn({ event: 'users.deactivated', userId, role: account.role, sessionsClosed: sessions, actorId: actor.sub }, 'account deactivated');
    return toDto(account);
  }

  async reactivate(userId: string, actor: AuthPrincipal): Promise<AccountDto> {
    const account = await this.deps.tx.run((db) => this.deps.users.setActive(userId, true, db));
    if (!account) throw new NotFoundError('Compte');
    this.deps.logger.info({ event: 'users.reactivated', userId, actorId: actor.sub }, 'account reactivated');
    return toDto(account);
  }

  private async revokeQuietly(revocations: SessionRevocationStore, userId: string, at: Date): Promise<void> {
    try {
      await revocations.revokeIssuedBefore(userId, at);
    } catch (err) {
      // Les refresh tokens sont déjà révoqués en base : l'accès s'éteint au plus tard à l'expiration du jeton (15 min).
      this.deps.logger.error({ err, userId }, 'immediate session revocation failed (redis) · access ends at token expiry');
    }
  }
}
