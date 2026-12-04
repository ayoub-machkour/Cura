/**
 * Espace connecté : la langue choisie (accueil ou Profil) est envoyée à l'API, à la connexion puis
 * à chaque changement. Les rappels écrits par le serveur (email, push) partent dans cette langue.
 * Sans réseau, rien de bloquant : la langue sera renvoyée à la prochaine ouverture.
 */
import type { UpdateLocaleRequest } from '@cura/shared';
import { useEffect } from 'react';
import { useLocale } from '@/i18n';
import { useApi } from '@/lib/session';

export function LocaleSync() {
  const api = useApi();
  const locale = useLocale();
  useEffect(() => {
    void api.put<void>('/me/locale', { locale } satisfies UpdateLocaleRequest).catch(() => undefined);
  }, [api, locale]);
  return null;
}
