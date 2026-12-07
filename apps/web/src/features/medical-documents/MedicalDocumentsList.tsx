import {
  CancelMedicalDocumentRequest,
  formatBirthDate,
  formatDateShort,
  MEDICAL_DOCUMENT_KIND_LABELS,
  type MedicalDocumentDto,
  type PatientDto,
} from '@cura/shared';
import { Ban, FilePen, FileText, Printer } from 'lucide-react';
import { useState } from 'react';
import { Form, TextareaField, useZodForm } from '@/components/form/form';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/feedback';
import { LoadMore } from '@/components/ui/load-more';
import { cn } from '@/lib/cn';
import { useCancelMedicalDocument, useMedicalDocuments } from './api';
import { PrintJob } from './PrintJob';
import { WriteDocumentDialog } from './WriteDocumentDialog';

/** En une ligne : ce que contient le document (premier médicament, durée de l'arrêt, titre…). */
export function documentSummary(d: MedicalDocumentDto): string {
  switch (d.kind) {
    case 'prescription': {
      const [first, ...rest] = d.content.items;
      return `${first?.medication ?? ''}${rest.length ? ` et ${rest.length} autre${rest.length > 1 ? 's' : ''}` : ''}`;
    }
    case 'sick_leave':
      return `${d.content.days} jour${d.content.days > 1 ? 's' : ''} à partir du ${formatBirthDate(d.content.startsOn)}`;
    case 'certificate':
      return d.content.title;
    case 'referral':
      return d.content.recipient;
  }
}

/**
 * Documents rédigés (ordonnances, arrêts, certificats, lettres), avec Imprimer et Annuler.
 * `readOnly` : stagiaire (consulte, n'imprime pas, n'annule pas).
 */
export function MedicalDocumentsList({
  documents,
  patientId,
  timezone,
  readOnly,
}: {
  documents: MedicalDocumentDto[];
  patientId: string;
  timezone: string;
  readOnly: boolean;
}) {
  const [printing, setPrinting] = useState<MedicalDocumentDto | null>(null);
  const [cancelling, setCancelling] = useState<MedicalDocumentDto | null>(null);
  return (
    <>
      <ul className="divide-y divide-border">
        {documents.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-3 py-2">
            <FileText className="size-4 shrink-0 text-ink-muted" aria-hidden />
            <div className={cn('min-w-0 flex-1', d.cancelled && 'text-ink-muted')}>
              <p className="flex flex-wrap items-center gap-2 font-medium">
                <span className={cn(d.cancelled && 'line-through')}>{MEDICAL_DOCUMENT_KIND_LABELS[d.kind]}</span>
                <span className="text-sm font-normal text-ink-muted">du {formatBirthDate(d.issuedOn)}</span>
                {d.cancelled ? (
                  <Badge tone="danger">Annulé</Badge>
                ) : d.sharedWithPatient ? (
                  <Badge tone="info">Copie dans l’application du patient</Badge>
                ) : (
                  <Badge>Gardé au cabinet</Badge>
                )}
              </p>
              <p className="truncate text-sm">{documentSummary(d)}</p>
              <p className="text-xs text-ink-muted">
                Dr {d.author.name}
                {d.author.asReplacement && ' (remplaçant)'}
                {d.cancelled && ` · annulé le ${formatDateShort(d.cancelled.at, timezone)} : ${d.cancelled.reason}`}
              </p>
            </div>
            {!readOnly && (
              <div className="flex shrink-0 gap-1">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setPrinting(d)}
                  aria-label={`Imprimer ${MEDICAL_DOCUMENT_KIND_LABELS[d.kind]} du ${formatBirthDate(d.issuedOn)}`}
                >
                  <Printer className="size-3.5" aria-hidden />
                  Imprimer
                </Button>
                {d.canCancel && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setCancelling(d)}
                    aria-label={`Annuler ${MEDICAL_DOCUMENT_KIND_LABELS[d.kind]} du ${formatBirthDate(d.issuedOn)}`}
                  >
                    <Ban className="size-3.5" aria-hidden />
                    Annuler
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {printing && <PrintJob document={printing} onDone={() => setPrinting(null)} />}
      <Dialog
        open={cancelling !== null}
        onOpenChange={(o) => !o && setCancelling(null)}
        title="Annuler ce document"
        description="Il reste dans le dossier, barré, avec le motif (et dans l’application du patient s’il y était). Pour corriger, rédigez-en un nouveau."
      >
        {cancelling && <CancelForm patientId={patientId} document={cancelling} onDone={() => setCancelling(null)} />}
      </Dialog>
    </>
  );
}

function CancelForm({ patientId, document: d, onDone }: { patientId: string; document: MedicalDocumentDto; onDone: () => void }) {
  const cancel = useCancelMedicalDocument(patientId);
  const form = useZodForm(CancelMedicalDocumentRequest, { defaultValues: { reason: '' } });
  return (
    <Form
      form={form}
      onSubmit={async (body) => {
        await cancel.mutateAsync({ id: d.id, body });
        onDone();
      }}
    >
      <p className="font-medium">
        {MEDICAL_DOCUMENT_KIND_LABELS[d.kind]} du {formatBirthDate(d.issuedOn)} · {documentSummary(d)}
      </p>
      <TextareaField name="reason" label="Motif de l’annulation" hint="Ex. : erreur de dosage, document refait." rows={2} required />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          Garder le document
        </Button>
        <Button type="submit" variant="danger" loading={form.formState.isSubmitting}>
          Annuler le document
        </Button>
      </div>
    </Form>
  );
}

/** Carte du dossier : tous les documents rédigés, et « Rédiger un document » hors consultation. */
export function MedicalDocumentsCard({ patient, timezone, readOnly }: { patient: PatientDto; timezone: string; readOnly: boolean }) {
  const docs = useMedicalDocuments(patient.id);
  const [writing, setWriting] = useState(false);
  const items = docs.data?.pages.flatMap((p) => p.data) ?? [];
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <FilePen className="size-4 text-primary" aria-hidden />
            Ordonnances et certificats
          </span>
        }
        description="Rédigés dans Cura, imprimés sur votre papier à en-tête. Un document ne se modifie pas : il s’annule et se refait."
        actions={
          !readOnly && (
            <Button variant="secondary" size="sm" onClick={() => setWriting(true)}>
              <FilePen className="size-3.5" aria-hidden />
              Rédiger un document
            </Button>
          )
        }
      />
      <CardBody>
        {docs.isPending ? (
          <Spinner />
        ) : docs.isError ? (
          <ErrorState error={docs.error} onRetry={() => void docs.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState icon={<FileText />} title="Aucun document rédigé">
            Ordonnance, arrêt de travail, certificat ou lettre : rédigez-les ici ou depuis le compte rendu d’une consultation.
          </EmptyState>
        ) : (
          <>
            <MedicalDocumentsList documents={items} patientId={patient.id} timezone={timezone} readOnly={readOnly} />
            <LoadMore hasMore={docs.hasNextPage} loading={docs.isFetchingNextPage} onLoad={() => void docs.fetchNextPage()} />
          </>
        )}
      </CardBody>
      {!readOnly && <WriteDocumentDialog patient={patient} open={writing} onClose={() => setWriting(false)} />}
    </Card>
  );
}
