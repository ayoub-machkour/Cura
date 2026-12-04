import type { Messages } from '@/i18n';

/**
 * Erreur rédigée pour l'utilisateur. `key` : son texte dans chaque langue (Messages['errors']) ;
 * le message (français) sert aux journaux et aux tests.
 */
export class UserFacingError extends Error {
  override name = 'UserFacingError';
  constructor(
    message: string,
    readonly key?: keyof Messages['errors'],
  ) {
    super(message);
  }
}
