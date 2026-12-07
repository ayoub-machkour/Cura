import {
  DOCUMENT_CATEGORIES,
  DOCUMENT_CATEGORY_LABELS,
  type DocumentCategory,
  type DocumentDto,
  formatDateShort,
  formatFileSize,
  mimeFromFileName,
  titleFromFileName,
  UploadDocumentQuery,
} from '@cura/shared';
import { Download, Eye, FileImage, FileText, Lock, Trash2, Upload } from 'lucide-react';
import { useState } from 'react';
import { Form, SelectField, TextField, useZodForm } from '@/components/form/form';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, ErrorState, errorMessage, Spinner } from '@/components/ui/feedback';
import { LoadMore } from '@/components/ui/load-more';
import { useApi } from '@/lib/api/provider';
import { cn } from '@/lib/cn';
import { downloadDocument, openDocument, useDeleteDocument, useDocuments, useDocumentUsage, useUploadDocument } from './api';

const CATEGORY_OPTIONS = DOCUMENT_CATEGORIES.map((c) => ({ value: c, label: DOCUMENT_CATEGORY_LABELS[c] }));
const ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

/**
 * Documents du dossier (ordonnances, analyses, imagerie…) : ceux que le patient ajoute depuis
 * l'application apparaissent ici aussitôt. Réservé au médecin (stagiaire : lecture).
 */
export function DocumentsCard({ patientId, timezone, readOnly = false }: { patientId: string; timezone: string; readOnly?: boolean }) {
  const [category, setCategory] = useState<DocumentCategory | undefined>(undefined);
  const [adding, setAdding] = useState(false);
  const docs = useDocuments(patientId, category);
  const usage = useDocumentUsage(patientId);
  const items = docs.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <FileText className="size-4 text-primary" aria-hidden />
            Documents
          </span>
        }
        description={
          <span className="inline-flex items-center gap-1">
            <Lock className="size-3" aria-hidden />
            {usage.data
              ? `${formatFileSize(usage.data.usedBytes)} utilisés sur ${formatFileSize(usage.data.quotaBytes)}`
              : 'Visibles uniquement par le médecin et le patient'}
          </span>
        }
        actions={
          !readOnly && (
            <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
              <Upload className="size-3.5" aria-hidden />
              Ajouter un document
            </Button>
          )
        }
      />
      <CardBody className="space-y-4">
        <div role="radiogroup" aria-label="Catégorie" className="flex flex-wrap gap-1.5">
          {[{ value: undefined, label: 'Tous' }, ...CATEGORY_OPTIONS].map((o) => (
            <button
              key={o.label}
              type="button"
              role="radio"
              aria-checked={category === o.value}
              onClick={() => setCategory(o.value)}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-medium',
                category === o.value
                  ? 'border-primary bg-primary-soft text-primary'
                  : 'border-border text-ink-muted hover:bg-surface-muted',
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
        {docs.isPending ? (
          <Spinner />
        ) : docs.isError ? (
          <ErrorState error={docs.error} onRetry={() => void docs.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState title="Aucun document">Les documents ajoutés par le patient depuis l’application apparaissent ici.</EmptyState>
        ) : (
          <>
            <ul className="divide-y divide-border">
              {items.map((d) => (
                <DocumentRow key={d.id} doc={d} timezone={timezone} readOnly={readOnly} />
              ))}
            </ul>
            <LoadMore hasMore={docs.hasNextPage} loading={docs.isFetchingNextPage} onLoad={() => void docs.fetchNextPage()} />
          </>
        )}
      </CardBody>
      <Dialog open={adding} onOpenChange={setAdding} title="Ajouter un document">
        {adding && <UploadForm patientId={patientId} maxFileBytes={usage.data?.maxFileBytes} onDone={() => setAdding(false)} />}
      </Dialog>
    </Card>
  );
}

function DocumentRow({ doc, timezone, readOnly }: { doc: DocumentDto; timezone: string; readOnly: boolean }) {
  const api = useApi();
  const remove = useDeleteDocument(doc.patientId);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const Icon = doc.mimeType === 'application/pdf' ? FileText : FileImage;
  const date = doc.documentDate ? formatDateShort(`${doc.documentDate}T12:00:00Z`, timezone) : formatDateShort(doc.createdAt, timezone);
  const run = (action: () => Promise<void>) => {
    setError(null);
    action().catch((err: unknown) => setError(errorMessage(err)));
  };

  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <Icon className="size-5 shrink-0 text-ink-muted" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          <span className="truncate">{doc.title}</span>
          <Badge tone="info">{DOCUMENT_CATEGORY_LABELS[doc.category]}</Badge>
        </p>
        <p className="text-xs text-ink-muted">
          {[date, formatFileSize(doc.sizeBytes), doc.uploadedByRole === 'patient' ? 'Ajouté par le patient' : 'Ajouté par le cabinet'].join(
            ' · ',
          )}
        </p>
        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
      </div>
      <div className="flex shrink-0 gap-1">
        <Button variant="ghost" size="sm" aria-label={`Ouvrir ${doc.title}`} onClick={() => run(() => openDocument(api, doc))}>
          <Eye className="size-3.5" aria-hidden />
          Ouvrir
        </Button>
        <Button variant="ghost" size="sm" aria-label={`Télécharger ${doc.title}`} onClick={() => run(() => downloadDocument(api, doc))}>
          <Download className="size-3.5" aria-hidden />
        </Button>
        {!readOnly &&
          (confirming ? (
            <>
              <Button
                variant="danger"
                size="sm"
                loading={remove.isPending}
                onClick={() => remove.mutate(doc.id, { onError: (e) => setError(errorMessage(e)) })}
              >
                Supprimer
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
                Garder
              </Button>
            </>
          ) : (
            <Button variant="ghost" size="sm" aria-label={`Supprimer ${doc.title}`} onClick={() => setConfirming(true)}>
              <Trash2 className="size-3.5" aria-hidden />
            </Button>
          ))}
      </div>
    </li>
  );
}

/**
 * Choix du fichier (format et taille vérifiés avant l'envoi), titre proposé d'après son nom.
 * Avec `consultationId`, le document est rattaché à ce compte rendu de consultation.
 */
export function UploadForm({
  patientId,
  maxFileBytes,
  consultationId,
  defaultCategory = 'report',
  onDone,
}: {
  patientId: string;
  maxFileBytes?: number;
  consultationId?: string;
  defaultCategory?: DocumentCategory;
  onDone: () => void;
}) {
  const upload = useUploadDocument(patientId);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const form = useZodForm(UploadDocumentQuery, { defaultValues: { category: defaultCategory, title: '', fileName: '', consultationId } });

  const pick = (picked: File | undefined) => {
    setFile(null);
    setFileError(null);
    if (!picked) return;
    if (!mimeFromFileName(picked.name)) return setFileError('Formats acceptés : PDF, JPG ou PNG.');
    if (maxFileBytes !== undefined && picked.size > maxFileBytes) {
      return setFileError(`Fichier trop volumineux : ${formatFileSize(maxFileBytes)} au plus.`);
    }
    setFile(picked);
    form.setValue('fileName', picked.name);
    if (!form.getValues('title')) form.setValue('title', titleFromFileName(picked.name));
  };

  return (
    <Form
      form={form}
      onSubmit={async (meta) => {
        if (!file) return setFileError('Choisissez un fichier.');
        // Le format envoyé est celui de l'extension : l'API vérifie qu'il correspond au contenu.
        const typed = new File([file], file.name, { type: mimeFromFileName(file.name)! });
        await upload.mutateAsync({ meta, file: typed });
        onDone();
      }}
    >
      <div className="space-y-1.5">
        <label htmlFor="document-file" className="block font-medium">
          Fichier{' '}
          <span className="text-danger" aria-hidden>
            *
          </span>
        </label>
        <input
          id="document-file"
          type="file"
          accept={ACCEPT}
          aria-describedby="document-file-hint"
          aria-invalid={fileError ? true : undefined}
          onChange={(e) => pick(e.target.files?.[0])}
          className="block w-full text-sm file:me-3 file:rounded-md file:border file:border-border-strong file:bg-surface file:px-3 file:py-1.5"
        />
        <p id="document-file-hint" className={cn('text-xs', fileError ? 'text-danger' : 'text-ink-muted')}>
          {fileError ??
            `PDF, JPG ou PNG${maxFileBytes ? `, ${formatFileSize(maxFileBytes)} au plus` : ''}${file ? ` · ${formatFileSize(file.size)}` : ''}`}
        </p>
      </div>
      <TextField name="title" label="Titre" required autoComplete="off" />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField name="category" label="Catégorie" options={CATEGORY_OPTIONS} />
        <TextField name="documentDate" label="Date du document" type="date" hint="Facultatif" />
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          Annuler
        </Button>
        <Button type="submit" loading={form.formState.isSubmitting}>
          Envoyer
        </Button>
      </div>
    </Form>
  );
}
