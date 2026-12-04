import { RefreshCw, TriangleAlert } from 'lucide-react';
import { useEffect } from 'react';
import { useRouteError } from 'react-router';
import { Button } from '@/components/ui/button';
import { isStaleChunkError, reloadOnceForNewVersion } from './new-version';
import { LocaleProvider, useText } from '@/i18n';
import { authText } from '@/features/auth/text';

/** Page d'erreur de l'application (au lieu du message technique par défaut). */
export function RouteError() {
  return (
    <LocaleProvider>
      <ErrorPage />
    </LocaleProvider>
  );
}

function ErrorPage() {
  const t = useText(authText);
  const error = useRouteError();
  const newVersion = isStaleChunkError(error);

  useEffect(() => {
    if (newVersion) reloadOnceForNewVersion();
  }, [newVersion]);

  return (
    <div role="alert" className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
      <TriangleAlert className="size-8 text-warning" aria-hidden />
      <h1 className="text-lg font-semibold">{newVersion ? t.newVersion : t.pageFailed}</h1>
      <p className="max-w-md text-ink-muted">{newVersion ? t.newVersionDetail : t.pageFailedDetail}</p>
      <Button onClick={() => window.location.reload()}>
        <RefreshCw className="size-4" aria-hidden />
        {t.reload}
      </Button>
    </div>
  );
}
