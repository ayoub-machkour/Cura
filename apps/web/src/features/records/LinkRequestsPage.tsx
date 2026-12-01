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

/**
 * Un patient s'inscrit seul dans l'application alors qu'il était déjà suivi : l'API repère
 * la correspondance (ou l'accueil la signale). On vérifie et on fusionne : son historique
 * apparaît alors dans l'application. Rien n'est fusionné sans validation humaine.
 */
export function LinkRequestsPage() {
  const requests = useLinkRequests();
  const approve = useApproveLinkRequest();
  const reject = useRejectLinkRequest();
  const [confirming, setConfirming] = useState<LinkRequestDto | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const items = requests.data?.pages.flatMap((p) => p.data) ?? [];
  const error = approve.error ?? reject.error;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Dossiers à rapprocher</h1>
        <p className="mt-0.5 text-ink-muted">Inscriptions dans l’application qui correspondent à un patient déjà suivi au cabinet.</p>
      </div>

      {result && <Alert tone="success">{result}</Alert>}
      {error && (
        <Alert tone="danger" title="Action impossible">
          {errorMessage(error)}
        </Alert>
      )}

      <Card>
        {requests.isError ? (
          <ErrorState error={requests.error} onRetry={() => void requests.refetch()} />
        ) : requests.isPending ? (
          <Spinner />
        ) : items.length === 0 ? (
          <EmptyState icon={<GitMerge />} title="Aucune demande en attente" />
        ) : (
          <>
            <ul aria-label="Demandes en attente" className="divide-y divide-border">
              {items.map((r) => (
                <li
                  key={r.id}
                  aria-label={`${r.source.firstName} ${r.source.lastName}`}
                  className="grid items-center gap-4 px-5 py-4 lg:grid-cols-[1fr_auto_1fr_auto]"
                >
                  <Side
                    title="Inscription dans l’application"
                    patient={r.source}
                    badge={r.sourceHasAccount && <Badge tone="info">Compte app</Badge>}
                  />
                  <ArrowRight className="hidden size-4 text-ink-subtle lg:block" aria-hidden />
                  <Side title="Dossier du cabinet (conservé)" patient={r.target} />
                  <div className="flex gap-2 lg:flex-col">
                    <Button size="sm" onClick={() => setConfirming(r)}>
                      Rapprocher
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
                      Ce n’est pas la même personne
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
        title="Confirmer le rapprochement"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(null)}>
              Retour
            </Button>
            <Button
              loading={approve.isPending}
              onClick={() => {
                if (!confirming) return;
                setResult(null);
                // L'erreur éventuelle est affichée via approve.error.
                approve.mutate(confirming.id, {
                  onSuccess: (merged) =>
                    setResult(
                      `Dossiers rapprochés : ${merged.patient.firstName} ${merged.patient.lastName} retrouve son historique dans l’application (${merged.movedAppointments} rendez-vous rattaché(s)).`,
                    ),
                  onSettled: () => setConfirming(null),
                });
              }}
            >
              Rapprocher définitivement
            </Button>
          </>
        }
      >
        <p>
          Vérifiez l’identité (date de naissance, téléphone). Les rendez-vous et le profil médical de l’inscription rejoignent le dossier du
          cabinet.
          <strong className="text-ink"> Cette opération est définitive.</strong>
        </p>
      </Dialog>
    </div>
  );
}

function Side({ title, patient, badge }: { title: string; patient: PatientDto; badge?: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="flex items-center gap-1.5 text-xs text-ink-muted">
        {title.startsWith('Inscription') && <Smartphone className="size-3" aria-hidden />}
        {title}
        {badge}
      </p>
      <Link to={`/patients/${patient.id}`} className="block rounded-md hover:bg-surface-muted">
        <PatientIdentity patient={patient} />
      </Link>
    </div>
  );
}
