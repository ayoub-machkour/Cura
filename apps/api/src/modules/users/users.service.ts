/**
 * Réglages du compte connecté. Les comptes du secrétariat et les accès temporaires sont gérés par
 * le médecin titulaire depuis l'équipe (module team) : il n'y a pas de compte administrateur.
 */
import type { Locale } from '@cura/shared';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { UsersRepository } from './users.repository';

export class UsersService {
  constructor(private readonly deps: { users: UsersRepository }) {}

  /** Langue choisie dans l'application (tout compte, pour lui-même). Idempotent. */
  async setLocale(principal: AuthPrincipal, locale: Locale): Promise<void> {
    await this.deps.users.setLocale(principal.sub, locale);
  }
}
