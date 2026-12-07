import {
  type ConsultationDto,
  DOCUMENT_CATEGORY_LABELS,
  type DocumentDto,
  formatDayLong,
  formatDateShort,
  formatTime,
  LIMITS,
  localDate,
  type PatientDto,
  startOfLocalDay,
  UpdateConsultationRequest,
  type VisitRecordDto,
} from '@cura/shared';
import { ClipboardPen, Eye, FilePen, FileText, Paperclip, Pencil, Stethoscope } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Form, FormError, TextareaField, TextField, useZodForm } from '@/components/form/form';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, ErrorState, errorMessage, Spinner } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { LoadMore } from '@/components/ui/load-more';
import { openDocument } from '@/features/documents/api';
import { UploadForm } from '@/features/documents/DocumentsCard';
import { MedicalDocumentsList } from '@/features/medical-documents/MedicalDocumentsList';
import { WriteDocumentDialog } from '@/features/medical-documents/WriteDocumentDialog';
import { useApi } from '@/lib/api/provider';
import { cn } from '@/lib/cn';
import { useCreateConsultation, useUpdateConsultation, useVisitRecords } from './api';

/** Ce que le médecin rédige : quel compte rendu, pour quelle visite. */
type Editing =
  | { kind: 'visit'; appointmentId: string; title: string }
  | { kind: 'free' }
  | { kind: 'edit'; consultation: ConsultationDto; title: string };

/**
 * Suivi des consultations du dossier, comme un suivi de colis : chaque visite avec ses étapes
 * datées (rendez-vous pris, arrivée, appel, fin), le compte rendu du médecin et les documents
 * joints ce jour-là. Médecin (écrit et corrige ses comptes rendus) et stagiaire (lecture).
 */
export function ConsultationsCard({ patient, timezone, readOnly }: { patient: PatientDto; timezone: string; readOnly: boolean }) {
  const patientId = patient.id;
  const records = useVisitRecords(patientId);
  const [writeFor, setWriteFor] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [attachTo, setAttachTo] = useState<string | null>(null);
  const items = records.data?.pages.flatMap((p) => p.data) ?? [];
  const loaded = records.isSuccess;
  // Venu de la file d'attente (« …#suivi ») : la visite en cours est en haut du suivi, on y va.
  useEffect(() => {
    if (loaded && window.location.hash === '#suivi') document.getElementById('suivi')?.scrollIntoView?.({ block: 'start' });
  }, [loaded]);

  return (
    <Card id="suivi">
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <ClipboardPen className="size-4 text-primary" aria-hidden />
            Suivi des consultations
          </span>
        }
        description="Chaque visite, de la plus récente à la plus ancienne, avec son compte rendu, ses ordonnances et ses documents. Le motif et le résumé pour le patient sont visibles dans son application ; l’examen, le diagnostic et la conduite à tenir restent au cabinet."
        actions={
          !readOnly && (
            <Button variant="secondary" size="sm" onClick={() => setEditing({ kind: 'free' })}>
              <Pencil className="size-3.5" aria-hidden />
              Noter une consultation sans rendez-vous
            </Button>
          )
        }
      />
      <CardBody>
        {records.isPending ? (
          <Spinner />
        ) : records.isError ? (
          <ErrorState error={records.error} onRetry={() => void records.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState icon={<Stethoscope />} title="Aucune consultation pour le moment">
            Dès que le patient est appelé en consultation, la visite apparaît ici, prête pour son compte rendu.
          </EmptyState>
        ) : (
          <>
            <ol aria-label="Consultations, de la plus récente à la plus ancienne" className="space-y-0">
              {items.map((item, i) => (
                <VisitItem
                  key={item.key}
                  item={item}
                  timezone={timezone}
                  readOnly={readOnly}
                  last={i === items.length - 1}
                  onWrite={(title) => item.appointment && setEditing({ kind: 'visit', appointmentId: item.appointment.id, title })}
                  onEdit={(title) => item.consultation && setEditing({ kind: 'edit', consultation: item.consultation, title })}
                  onAttach={() => item.consultation && setAttachTo(item.consultation.id)}
                  onWriteDocument={() => item.consultation && setWriteFor(item.consultation.id)}
                  patientId={patientId}
                />
              ))}
            </ol>
            <LoadMore hasMore={records.hasNextPage} loading={records.isFetchingNextPage} onLoad={() => void records.fetchNextPage()} />
          </>
        )}
      </CardBody>

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title={editing?.kind === 'edit' ? 'Corriger le compte rendu' : 'Compte rendu de consultation'}
        description={
          editing && editing.kind !== 'free'
            ? editing.title
            : 'Consultation sans rendez-vous (avis, résultat commenté, visite notée après coup).'
        }
        size="lg"
      >
        {editing && <ReportForm patientId={patientId} timezone={timezone} editing={editing} onDone={() => setEditing(null)} />}
      </Dialog>
      {!readOnly && (
        <WriteDocumentDialog
          patient={patient}
          consultationId={writeFor ?? undefined}
          open={writeFor !== null}
          onClose={() => setWriteFor(null)}
        />
      )}
      <Dialog open={attachTo !== null} onOpenChange={(open) => !open && setAttachTo(null)} title="Joindre un fichier au compte rendu">
        {attachTo && (
          <UploadForm patientId={patientId} consultationId={attachTo} defaultCategory="prescription" onDone={() => setAttachTo(null)} />
        )}
      </Dialog>
    </Card>
  );
}

function VisitItem(props: {
  item: VisitRecordDto;
  timezone: string;
  readOnly: boolean;
  last: boolean;
  onWrite: (title: string) => void;
  onEdit: (title: string) => void;
  onAttach: () => void;
  onWriteDocument: () => void;
  patientId: string;
}) {
  const { item, timezone: tz, readOnly } = props;
  const { appointment, consultation } = item;
  const what = appointment ? appointment.typeLabel : 'Consultation sans rendez-vous';
  const title = `${formatDayLong(item.at, tz)} · ${what}`;
  const inProgress = appointment !== null && appointment.completedAt === null;

  return (
    <li className="relative flex gap-4 pb-6">
      {/* Fil du suivi : un point par visite, relié à la suivante. */}
      <div className="flex flex-col items-center" aria-hidden>
        <span
          className={cn('mt-1.5 size-3 rounded-full border-2', inProgress ? 'border-primary bg-primary' : 'border-primary bg-surface')}
        />
        {!props.last && <span className="mt-1 w-px flex-1 bg-border" />}
      </div>
      <article className="min-w-0 flex-1 space-y-3" aria-label={title}>
        <header className="space-y-1">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            <span className="first-letter:uppercase">{formatDayLong(item.at, tz)}</span>
            <span className="text-ink-muted">·</span>
            <span>{what}</span>
            {inProgress && <Badge tone="info">En consultation</Badge>}
          </p>
          <p className="text-sm text-ink-muted">
            Dr {item.doctor.name}
            {consultation?.author.asReplacement && ` · compte rendu du Dr ${consultation.author.name} (remplaçant)`}
          </p>
        </header>

        {appointment && <Steps appointment={appointment} timezone={tz} />}

        {consultation ? (
          <Report consultation={consultation} timezone={tz} />
        ) : (
          <p className="text-sm text-ink-muted">Pas encore de compte rendu pour cette visite.</p>
        )}

        {item.medicalDocuments.length > 0 && (
          <section aria-label="Ordonnances et certificats de la consultation">
            <MedicalDocumentsList documents={item.medicalDocuments} patientId={props.patientId} timezone={tz} readOnly={readOnly} />
          </section>
        )}

        {item.documents.length > 0 && <AttachedDocuments documents={item.documents} />}

        {!readOnly && (
          <div className="flex flex-wrap gap-2">
            {!consultation && appointment && (
              <Button size="sm" onClick={() => props.onWrite(title)}>
                <ClipboardPen className="size-3.5" aria-hidden />
                Écrire le compte rendu
              </Button>
            )}
            {consultation?.canEdit && (
              <Button size="sm" variant="secondary" onClick={() => props.onEdit(title)}>
                <Pencil className="size-3.5" aria-hidden />
                Corriger le compte rendu
              </Button>
            )}
            {consultation && (
              <Button size="sm" variant="secondary" onClick={props.onWriteDocument}>
                <FilePen className="size-3.5" aria-hidden />
                Rédiger une ordonnance ou un certificat
              </Button>
            )}
            {consultation && (
              <Button size="sm" variant="secondary" onClick={props.onAttach}>
                <Paperclip className="size-3.5" aria-hidden />
                Joindre un fichier (bilan, scan…)
              </Button>
            )}
          </div>
        )}
      </article>
    </li>
  );
}

/** Les étapes de la visite, chacune à son heure (celles qui n'ont pas eu lieu n'apparaissent pas). */
function Steps({ appointment: a, timezone: tz }: { appointment: NonNullable<VisitRecordDto['appointment']>; timezone: string }) {
  const minutes =
    a.startedAt && a.completedAt ? Math.max(1, Math.round((Date.parse(a.completedAt) - Date.parse(a.startedAt)) / 60_000)) : null;
  const steps = [
    a.isWalkIn
      ? { label: 'Venu sans rendez-vous', at: null }
      : { label: `Rendez-vous pris le ${formatDateShort(a.bookedAt, tz)} pour ${formatTime(a.startsAt, tz)}`, at: null },
    a.checkedInAt && { label: 'Arrivé au cabinet', at: a.checkedInAt },
    a.startedAt && { label: 'Appelé en consultation', at: a.startedAt },
    a.completedAt && { label: `Consultation terminée${minutes ? ` (${minutes} min)` : ''}`, at: a.completedAt },
  ].filter((s): s is { label: string; at: string | null } => Boolean(s));
  return (
    <ol aria-label="Étapes de la visite" className="flex flex-wrap gap-x-2 gap-y-1 text-xs">
      {steps.map((s) => (
        <li key={s.label} className="rounded-full bg-surface-muted px-2.5 py-1 text-ink-muted">
          {s.at && <span className="font-medium text-ink tabular-nums">{formatTime(s.at, tz)} </span>}
          {s.label}
        </li>
      ))}
    </ol>
  );
}

function Report({ consultation: c, timezone: tz }: { consultation: ConsultationDto; timezone: string }) {
  const corrected = c.updatedAt !== c.createdAt;
  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <dl className="grid gap-3 sm:grid-cols-2">
        <Section label="Motif" value={c.reason} />
        {c.clinical && (
          <>
            <Section label="Diagnostic" value={c.clinical.diagnosis} />
            <Section label="Examen" value={c.clinical.examination} wide />
            <Section label="Conduite à tenir" value={c.clinical.plan} wide />
          </>
        )}
        {c.patientSummary && (
          <div className="sm:col-span-2">
            <dt className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
              Résumé pour le patient
              <Badge tone="info">Visible par le patient dans son application</Badge>
            </dt>
            <dd className="mt-1 whitespace-pre-line">{c.patientSummary}</dd>
          </div>
        )}
      </dl>
      <p className="text-xs text-ink-subtle">
        Écrit le {formatDateShort(c.createdAt, tz)} à {formatTime(c.createdAt, tz)}
        {corrected && ` · corrigé le ${formatDateShort(c.updatedAt, tz)} à ${formatTime(c.updatedAt, tz)}`}
      </p>
    </div>
  );
}

function Section({ label, value, wide = false }: { label: string; value: string | null; wide?: boolean }): ReactNode {
  if (!value) return null;
  return (
    <div className={cn(wide && 'sm:col-span-2')}>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="mt-1 whitespace-pre-line">{value}</dd>
    </div>
  );
}

function AttachedDocuments({ documents }: { documents: DocumentDto[] }) {
  const api = useApi();
  const [error, setError] = useState<string | null>(null);
  return (
    <section aria-label="Documents joints" className="space-y-1">
      <ul className="flex flex-wrap gap-2">
        {documents.map((d) => (
          <li key={d.id}>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Ouvrir ${d.title}`}
              onClick={() => {
                setError(null);
                openDocument(api, d).catch((err: unknown) => setError(errorMessage(err)));
              }}
            >
              <FileText className="size-3.5" aria-hidden />
              {d.title}
              <span className="text-xs text-ink-muted">({DOCUMENT_CATEGORY_LABELS[d.category]})</span>
              <Eye className="size-3.5" aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

/** « 09:05 » dans le fuseau du cabinet : la valeur attendue par un champ heure. */
const hoursMinutes = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);

/**
 * Rédaction (ou correction) du compte rendu. Chaque rubrique est facultative, une au moins est
 * remplie. Sans rendez-vous : date et heure de la consultation, jamais dans le futur.
 */
function ReportForm({
  patientId,
  timezone,
  editing,
  onDone,
}: {
  patientId: string;
  timezone: string;
  editing: Editing;
  onDone: () => void;
}) {
  const create = useCreateConsultation(patientId);
  const update = useUpdateConsultation(patientId);
  const current = editing.kind === 'edit' ? editing.consultation : null;
  const form = useZodForm(UpdateConsultationRequest, {
    defaultValues: {
      reason: current?.reason ?? '',
      examination: current?.clinical?.examination ?? '',
      diagnosis: current?.clinical?.diagnosis ?? '',
      plan: current?.clinical?.plan ?? '',
      patientSummary: current?.patientSummary ?? '',
    },
  });
  const now = new Date();
  const [day, setDay] = useState(localDate(now, timezone));
  const [time, setTime] = useState(hoursMinutes(now, timezone));
  const [whenError, setWhenError] = useState<string | null>(null);

  return (
    <Form
      form={form}
      onSubmit={async (fields) => {
        if (editing.kind === 'edit') {
          await update.mutateAsync({ id: editing.consultation.id, body: fields });
        } else if (editing.kind === 'visit') {
          await create.mutateAsync({ ...fields, appointmentId: editing.appointmentId });
        } else {
          const [h, m] = time.split(':').map(Number);
          const at = new Date(startOfLocalDay(day, timezone).getTime() + ((h ?? 0) * 60 + (m ?? 0)) * 60_000);
          if (Number.isNaN(at.getTime())) return setWhenError('Date ou heure invalide.');
          if (at.getTime() > Date.now()) return setWhenError('Une consultation ne peut pas être datée dans le futur.');
          setWhenError(null);
          await create.mutateAsync({ ...fields, occurredAt: at.toISOString() });
        }
        onDone();
      }}
    >
      {editing.kind === 'free' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1.5">
            <span className="block font-medium">Date de la consultation</span>
            <Input type="date" value={day} max={localDate(now, timezone)} onChange={(e) => setDay(e.target.value)} required />
          </label>
          <label className="space-y-1.5">
            <span className="block font-medium">Heure</span>
            <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} required />
          </label>
          {whenError && (
            <p role="alert" className="text-sm text-danger sm:col-span-2">
              {whenError}
            </p>
          )}
        </div>
      )}
      <TextField name="reason" label="Motif de la consultation" maxLength={LIMITS.consultationReason.max} autoComplete="off" />
      <TextareaField
        name="examination"
        label="Examen"
        hint="Ce que vous avez constaté (constantes, examen clinique)."
        rows={3}
        maxLength={LIMITS.consultationExamination.max}
      />
      <TextareaField name="diagnosis" label="Diagnostic" rows={2} maxLength={LIMITS.consultationDiagnosis.max} />
      <TextareaField
        name="plan"
        label="Conduite à tenir"
        hint="Traitement, examens demandés, contrôle prévu."
        rows={3}
        maxLength={LIMITS.consultationPlan.max}
      />
      <TextareaField
        name="patientSummary"
        label="Résumé pour le patient"
        hint="Visible par le patient dans son application, avec le motif. Écrivez-le simplement, pour lui. Laissez vide pour ne rien lui montrer."
        rows={3}
        maxLength={LIMITS.consultationSummary.max}
      />
      <Alert tone="info">
        Examen, diagnostic et conduite à tenir restent au cabinet (médecin et stagiaire). Le secrétariat ne voit jamais le compte rendu.
      </Alert>
      <FormError />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          Annuler
        </Button>
        <Button type="submit" loading={form.formState.isSubmitting}>
          {editing.kind === 'edit' ? 'Enregistrer la correction' : 'Enregistrer le compte rendu'}
        </Button>
      </div>
    </Form>
  );
}
