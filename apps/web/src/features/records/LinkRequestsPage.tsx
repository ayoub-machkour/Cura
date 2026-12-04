import type { LinkRequestDto, PatientDto } from '@cura/shared';
import { ArrowRight, GitMerge, Smartphone } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, ErrorState, errorMessage, Spinner } from '@/components/ui/feedback';
import { LoadMore } from '@/components/ui/load-more';
import { PatientIdentity } from '@/features/patients/PatientPicker';
import { useApproveLinkRequest, useLinkRequests, useRejectLinkRequest } from './api';
import { useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { recordText } from './text';

/**
 * Un patient s'inscrit seul dans l'application alors qu'il était déjà suivi : l'API repère
 * la correspondance (ou l'accueil la signale). On vérifie et on fusionne : son historique
 * apparaît alors dans l'application. Rien n'est fusionné sans validation humaine.
 */
export function LinkRequestsPage() {
  const requests = useLinkRequests();
  const t = useText(recordText);
  const tc = useText(commonText);
  const approve = useApproveLinkRequest();
  const reject = useRejectLinkRequest();
  const [confirming, setConfirming] = useState<LinkRequestDto | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const items = requests.data?.pages.flatMap((p) => p.data) ?? [];
  const error = approve.error ?? reject.error;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold">{t.title}</h1>
        <p className="mt-0.5 text-ink-muted">{t.intro}</p>
      </div>

      {result && <Alert tone="success">{result}</Alert>}
      {error && (
        <Alert tone="danger" title={tc.actionFailed}>
          {errorMessage(error)}
        </Alert>
      )}

      <Card>
        {requests.isError ? (
          <ErrorState error={requests.error} onRetry={() => void requests.refetch()} />
        ) : requests.isPending ? (
          <Spinner />
        ) : items.length === 0 ? (
          <EmptyState icon={<GitMerge />} title={t.none} />
        ) : (
          <>
            <ul aria-label={t.pending} className="divide-y divide-border">
              {items.map((r) => (
                <li
                  key={r.id}
                  aria-label={`${r.source.firstName} ${r.source.lastName}`}
                  className="grid items-center gap-4 px-5 py-4 lg:grid-cols-[1fr_auto_1fr_auto]"
                >
                  <Side
                    title={t.fromApp}
                    fromApp
                    patient={r.source}
                    badge={r.sourceHasAccount && <Badge tone="info">{t.appAccount}</Badge>}
                  />
                  <ArrowRight className="hidden size-4 text-ink-subtle lg:block rtl:rotate-180" aria-hidden />
                  <Side title={t.practiceRecord} patient={r.target} />
                  <div className="flex gap-2 lg:flex-col">
                    <Button size="sm" onClick={() => setConfirming(r)}>
                      {t.merge}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={reject.isPending && reject.variables === r.id}
                      onClick={() => {
                        setResult(null);
                        reject.mutate(r.id);
                      }}
                    >
                      {t.notSame}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
            <LoadMore hasMore={requests.hasNextPage} loading={requests.isFetchingNextPage} onLoad={() => void requests.fetchNextPage()} />
          </>
        )}
      </Card>

      <Dialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={t.confirmTitle}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(null)}>
              {t.back}
            </Button>
            <Button
              loading={approve.isPending}
              onClick={() => {
                if (!confirming) return;
                setResult(null);
                // L'erreur éventuelle est affichée via approve.error.
                approve.mutate(confirming.id, {
                  onSuccess: (merged) =>
                    setResult(t.merged(`${merged.patient.firstName} ${merged.patient.lastName}`, merged.movedAppointments)),
                  onSettled: () => setConfirming(null),
                });
              }}
            >
              {t.mergeForGood}
            </Button>
          </>
        }
      >
        <p>
          {t.checkIdentity} <strong className="text-ink">{t.final}</strong>
        </p>
      </Dialog>
    </div>
  );
}

function Side({ title, patient, badge, fromApp }: { title: string; patient: PatientDto; badge?: ReactNode; fromApp?: boolean }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="flex items-center gap-1.5 text-xs text-ink-muted">
        {fromApp && <Smartphone className="size-3" aria-hidden />}
        {title}
        {badge}
      </p>
      <Link to={`/patients/${patient.id}`} className="block rounded-md hover:bg-surface-muted">
        <PatientIdentity patient={patient} />
      </Link>
    </div>
  );
}
