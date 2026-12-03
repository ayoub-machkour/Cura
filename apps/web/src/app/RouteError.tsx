import { RefreshCw, TriangleAlert } from 'lucide-react';
import { useEffect } from 'react';
import { useRouteError } from 'react-router';
import { Button } from '@/components/ui/button';
import { isStaleChunkError, reloadOnceForNewVersion } from './new-version';

/** Page d'erreur de l'application (au lieu du message technique par défaut). */
export function RouteError() {
  const error = useRouteError();
  const newVersion = isStaleChunkError(error);

  useEffect(() => {
    if (newVersion) reloadOnceForNewVersion();
  }, [newVersion]);

  return (
    <div role="alert" className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
      <TriangleAlert className="size-8 text-warning" aria-hidden />
      <h1 className="text-lg font-semibold">
        {newVersion ? 'Une nouvelle version de Cura est disponible' : 'Cette page n’a pas pu s’afficher'}
      </h1>
      <p className="max-w-md text-ink-muted">
        {newVersion
          ? 'L’application a été mise à jour pendant que la page était ouverte. Rechargez pour continuer.'
          : 'Une erreur inattendue est survenue. Rechargez la page ; si le problème continue, prévenez l’administrateur.'}
      </p>
      <Button onClick={() => window.location.reload()}>
        <RefreshCw className="size-4" aria-hidden />
        Recharger
      </Button>
    </div>
  );
}
