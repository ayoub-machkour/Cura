import { LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApiError } from '@/lib/api/client';
import { cn } from '@/lib/cn';
import { UserFacingError } from '@/lib/errors';
import { Alert } from './alert';
import { Button } from './button';

export function Spinner({ label = 'Chargement…', className }: { label?: string; className?: string }) {
  return (
    <div role="status" className={cn('flex items-center justify-center gap-2 py-10 text-ink-muted', className)}>
      <LoaderCircle className="size-5 animate-spin" aria-hidden />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      {icon && <div className="text-ink-subtle [&_svg]:size-8">{icon}</div>}
      <p className="font-medium">{title}</p>
      {children && <div className="max-w-sm text-ink-muted">{children}</div>}
    </div>
  );
}

/** Message lisible pour l'utilisateur : celui de l'API (déjà rédigé pour lui), sinon un message générique. */
export function errorMessage(error: unknown): string {
  return error instanceof ApiError || error instanceof UserFacingError ? error.message : 'Une erreur inattendue est survenue.';
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const requestId = error instanceof ApiError ? error.requestId : undefined;
  return (
    <div className="p-5">
      <Alert tone="danger" title="Impossible de charger les données">
        <p>{errorMessage(error)}</p>
        {requestId && <p className="mt-1 text-xs">Référence : {requestId}</p>}
        {onRetry && (
          <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
            Réessayer
          </Button>
        )}
      </Alert>
    </div>
  );
}
