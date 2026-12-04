import { LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApiError } from '@/lib/api/client';
import { cn } from '@/lib/cn';
import { apiErrorText } from '@cura/shared';
import { getLocale, textNow, useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { UserFacingError } from '@/lib/errors';
import { Alert } from './alert';
import { Button } from './button';

export function Spinner({ label, className }: { label?: string; className?: string }) {
  const t = useText(commonText);
  return (
    <div role="status" className={cn('flex items-center justify-center gap-2 py-10 text-ink-muted', className)}>
      <LoaderCircle className="size-5 animate-spin" aria-hidden />
      <span>{label ?? t.loading}</span>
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

/**
 * Message lisible pour l'utilisateur, dans sa langue : celui de l'API (traduit par son code en
 * darija), une erreur rédigée pour lui, sinon un message générique.
 */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return apiErrorText(error, getLocale());
  if (error instanceof UserFacingError) return error.message;
  return textNow(commonText).unexpected;
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const t = useText(commonText);
  const requestId = error instanceof ApiError ? error.requestId : undefined;
  return (
    <div className="p-5">
      <Alert tone="danger" title={t.loadFailed}>
        <p>{errorMessage(error)}</p>
        {requestId && <p className="mt-1 text-xs">{t.reference(requestId)}</p>}
        {onRetry && (
          <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
            {t.retry}
          </Button>
        )}
      </Alert>
    </div>
  );
}
