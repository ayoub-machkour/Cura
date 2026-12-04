import { apiErrorText, validationText } from '@cura/shared';
import { getLocale, messages } from '@/i18n';
import { ApiError } from '@/lib/api';
import { UserFacingError } from '@/lib/errors';

/** Message lisible pour le patient, dans sa langue : erreur de l'API (par code), erreur rédigée, sinon générique. */
export function errorText(error: unknown): string {
  if (error instanceof ApiError) return apiErrorText(error, getLocale());
  if (error instanceof UserFacingError) return error.key ? messages().errors[error.key] : error.message;
  return messages().errors.unexpected;
}

/** Message de validation d'un champ (schéma partagé ou API), dans la langue du patient. */
export const fieldErrorText = (message: string) => validationText(message, getLocale());
