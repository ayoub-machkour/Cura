/** Erreur dont le message est rédigé pour l'utilisateur et peut être affiché tel quel. */
export class UserFacingError extends Error {
  override name = 'UserFacingError';
}
