import { ApiError } from '@/lib/api';
import { UserFacingError } from '@/lib/errors';

/** Message lisible pour le patient : celui de l'API (déjà rédigé pour lui), sinon un message générique. */
export function errorText(error: unknown): string {
  if (error instanceof ApiError || error instanceof UserFacingError) return error.message;
  return 'Une erreur inattendue est survenue. Réessayez.';
}
