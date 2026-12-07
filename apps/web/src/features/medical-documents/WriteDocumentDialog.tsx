import {
  ageFrom,
  bornOn,
  CertificateContent,
  type CreateMedicalDocumentRequest,
  localDate,
  MEDICAL_DOCUMENT_KIND_LABELS,
  type MedicalDocumentDto,
  type MedicalDocumentKind,
  type PatientDto,
  patientDesignation,
  PrescriptionContent,
  ReferralContent,
  SickLeaveContent,
} from '@cura/shared';
import { FileSignature, Mail, Pill, Plus, Printer, Stethoscope, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useFieldArray, useFormContext, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { CheckboxField, Form, NumberField, SelectField, TextareaField, TextField, useZodForm } from '@/components/form/form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { useCurrentUser } from '@/features/auth/session';
import { useDoctorContext } from '@/features/doctors/doctor-context';
import { allergyAlerts } from '@/features/medications/allergy';
import { KnownAllergies, LineAllergyAlerts } from '@/features/medications/AllergyNotice';
import { type Medication, type MedicationCatalog, prescriptionLine } from '@/features/medications/catalog';
import { useMedicationCatalog, usePatientAllergies } from '@/features/medications/hooks';
import { MedicationField } from '@/features/medications/MedicationField';
import { useCreateMedicalDocument } from './api';
import { PrintJob } from './PrintJob';

const KINDS: { kind: MedicalDocumentKind; icon: typeof Pill; hint: string }[] = [
  { kind: 'prescription', icon: Pill, hint: 'Médicaments, posologie et durée, ligne par ligne.' },
  { kind: 'sick_leave', icon: Stethoscope, hint: 'Nombre de jours, date de début, sorties autorisées ou non.' },
  { kind: 'certificate', icon: FileSignature, hint: 'Bonne santé, aptitude au sport, absence scolaire… prérempli, à relire.' },
  { kind: 'referral', icon: Mail, hint: 'Lettre à un confrère pour avis ou prise en charge.' },
];

const SHARE_LABEL = 'Envoyer une copie dans l’application du patient (sans cachet ni signature : elle ne remplace pas l’original)';
const shared = <T extends z.ZodType>(content: T) => z.object({ content, sharedWithPatient: z.boolean() });

/** Certificats les plus demandés : titre et texte préremplis, que le médecin relit et complète. */
const CERTIFICATES = {
  good_health: {
    label: 'Bonne santé',
    title: 'Certificat médical de bonne santé',
    text: 'et n’avoir constaté aucun signe clinique de maladie évolutive ou contagieuse.',
  },
  sport: {
    label: 'Aptitude au sport',
    title: 'Certificat de non contre-indication à la pratique du sport',
    text: 'et n’avoir constaté, à ce jour, aucune contre-indication clinique à la pratique du sport, y compris en compétition.',
  },
  school: {
    label: 'Absence scolaire',
    title: 'Certificat médical d’absence scolaire',
    text: 'et que son état de santé a nécessité une absence de l’établissement scolaire du ………… au ………… inclus.',
  },
  free: { label: 'Autre (texte libre)', title: 'Certificat médical', text: 'et ' },
} as const;
type CertificateKey = keyof typeof CERTIFICATES;

/**
 * Rédiger une ordonnance, un arrêt de travail, un certificat ou une lettre d'orientation, rattaché
 * au compte rendu quand il y en a un. Une fois enregistré, le document s'imprime aussitôt.
 */
export function WriteDocumentDialog({
  patient,
  consultationId,
  open,
  onClose,
}: {
  patient: PatientDto;
  consultationId?: string;
  open: boolean;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<MedicalDocumentKind | null>(null);
  const [issued, setIssued] = useState<MedicalDocumentDto | null>(null);
  const [printing, setPrinting] = useState(false);
  const close = () => {
    setKind(null);
    setIssued(null);
    onClose();
  };
  const title = issued
    ? `${MEDICAL_DOCUMENT_KIND_LABELS[issued.kind]} enregistré(e)`
    : kind
      ? MEDICAL_DOCUMENT_KIND_LABELS[kind]
      : 'Rédiger un document';

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(o) => !o && close()}
        title={title}
        description={`Pour ${patient.firstName} ${patient.lastName}`}
        size="lg"
      >
        {issued ? (
          <div className="space-y-4">
            <Alert tone="success">
              {issued.sharedWithPatient
                ? 'Enregistré. Une copie est dans l’application du patient (s’il l’utilise). Imprimez l’original pour le signer et le remettre.'
                : 'Enregistré dans le dossier, gardé au cabinet. Imprimez-le pour le remettre au patient.'}
            </Alert>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={close}>
                Fermer
              </Button>
              <Button onClick={() => setPrinting(true)} loading={printing}>
                <Printer className="size-4" aria-hidden />
                Imprimer
              </Button>
            </div>
          </div>
        ) : kind === null ? (
          <ul className="grid gap-3 sm:grid-cols-2">
            {KINDS.map(({ kind: k, icon: Icon, hint }) => (
              <li key={k}>
                <button
                  type="button"
                  onClick={() => setKind(k)}
                  className="flex h-full w-full cursor-pointer flex-col items-start gap-1 rounded-lg border border-border p-4 text-start hover:border-primary hover:bg-primary-soft"
                >
                  <span className="flex items-center gap-2 font-medium">
                    <Icon className="size-4 text-primary" aria-hidden />
                    {MEDICAL_DOCUMENT_KIND_LABELS[k]}
                  </span>
                  <span className="text-sm text-ink-muted">{hint}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <KindForm kind={kind} patient={patient} consultationId={consultationId} onBack={() => setKind(null)} onIssued={setIssued} />
        )}
      </Dialog>
      {printing && issued && <PrintJob document={issued} onDone={() => setPrinting(false)} />}
    </>
  );
}

function KindForm(props: {
  kind: MedicalDocumentKind;
  patient: PatientDto;
  consultationId?: string;
  onBack: () => void;
  onIssued: (doc: MedicalDocumentDto) => void;
}) {
  switch (props.kind) {
    case 'prescription':
      return <PrescriptionForm {...props} />;
    case 'sick_leave':
      return <SickLeaveForm {...props} />;
    case 'certificate':
      return <CertificateForm {...props} />;
    case 'referral':
      return <ReferralForm {...props} />;
  }
}

type FormProps = Parameters<typeof KindForm>[0];

/** Envoi commun : type, rattachement au compte rendu, copie au patient. */
function useIssue({ patient, consultationId, onIssued }: FormProps) {
  const create = useCreateMedicalDocument(patient.id);
  return async (body: Omit<CreateMedicalDocumentRequest, 'consultationId'>) => {
    onIssued(await create.mutateAsync({ ...body, consultationId } as CreateMedicalDocumentRequest));
  };
}

function Actions({ onBack }: { onBack: () => void }) {
  const { formState } = useFormContext();
  return (
    <div className="flex justify-between gap-2 pt-2">
      <Button variant="ghost" onClick={onBack}>
        Choisir un autre document
      </Button>
      <Button type="submit" loading={formState.isSubmitting}>
        Enregistrer le document
      </Button>
    </div>
  );
}

const PrescriptionSchema = shared(PrescriptionContent);
const EMPTY_LINE = { medication: '', dosage: '', instructions: '', duration: '' };

function PrescriptionForm(props: FormProps) {
  const issue = useIssue(props);
  const form = useZodForm(PrescriptionSchema, { defaultValues: { content: { items: [EMPTY_LINE], notes: '' }, sharedWithPatient: true } });
  const lines = useFieldArray({ control: form.control, name: 'content.items' });
  const itemsError = form.formState.errors.content?.items?.root?.message ?? form.formState.errors.content?.items?.message;
  const catalog = useMedicationCatalog();
  const allergies = usePatientAllergies(props.patient.id);
  const catalogState = catalog.isPending ? 'loading' : catalog.isError ? 'error' : 'ready';
  // Médicament choisi dans la liste, par ligne (identifiant stable de la ligne).
  const [picked, setPicked] = useState<Record<string, Medication>>({});
  return (
    <Form form={form} onSubmit={(v) => issue({ kind: 'prescription', ...v })}>
      <KnownAllergies allergies={allergies.data ?? []} state={allergies.isPending ? 'loading' : allergies.isError ? 'error' : 'ready'} />
      <ol className="space-y-3">
        {lines.fields.map((line, i) => (
          <li key={line.id} className="space-y-3 rounded-lg border border-border p-3" aria-label={`Médicament ${i + 1}`}>
            <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
              <MedicationField
                name={`content.items.${i}.medication`}
                dosageName={`content.items.${i}.dosage`}
                label={`Médicament ${i + 1}`}
                catalog={catalog.data ?? null}
                catalogState={catalogState}
                onPick={(m) => setPicked((p) => ({ ...p, [line.id]: m }))}
              />
              <TextField name={`content.items.${i}.dosage`} label="Dosage" hint="Ex. : 1 g, 500 mg" autoComplete="off" />
            </div>
            <LineAllergies index={i} allergies={allergies.data ?? []} catalog={catalog.data ?? null} picked={picked[line.id]} />
            <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
              <TextField
                name={`content.items.${i}.instructions`}
                label="Posologie"
                hint="Ex. : 1 comprimé matin et soir"
                required
                autoComplete="off"
              />
              <TextField name={`content.items.${i}.duration`} label="Durée" hint="Ex. : 7 jours" autoComplete="off" />
            </div>
            {lines.fields.length > 1 && (
              <Button size="sm" variant="ghost" onClick={() => lines.remove(i)}>
                <Trash2 className="size-3.5" aria-hidden />
                Retirer le médicament {i + 1}
              </Button>
            )}
          </li>
        ))}
      </ol>
      {itemsError && (
        <p role="alert" className="text-sm text-danger">
          {itemsError}
        </p>
      )}
      {lines.fields.length < 20 && (
        <Button variant="secondary" size="sm" onClick={() => lines.append(EMPTY_LINE)}>
          <Plus className="size-3.5" aria-hidden />
          Ajouter un médicament
        </Button>
      )}
      <TextareaField name="content.notes" label="Recommandations" hint="Facultatif. Imprimé sous les médicaments." rows={2} />
      <CheckboxField name="sharedWithPatient" label={SHARE_LABEL} />
      <Actions onBack={props.onBack} />
    </Form>
  );
}

/** Alerte sous une ligne si le médicament correspond à une allergie notée au dossier. */
function LineAllergies({
  index,
  allergies,
  catalog,
  picked,
}: {
  index: number;
  allergies: readonly string[];
  catalog: MedicationCatalog | null;
  picked: Medication | undefined;
}) {
  const medication = (useWatch({ name: `content.items.${index}.medication` }) as string | undefined) ?? '';
  // Le choix de la liste ne compte que si le texte n'a pas été modifié depuis.
  const known = picked && prescriptionLine(picked).medication === medication ? picked : null;
  return <LineAllergyAlerts alerts={allergyAlerts(medication, allergies, catalog, known)} />;
}

const SickLeaveSchema = shared(SickLeaveContent);

function SickLeaveForm(props: FormProps) {
  const issue = useIssue(props);
  const tz = useDoctorContext().doctor?.timezone ?? 'UTC';
  const form = useZodForm(SickLeaveSchema, {
    defaultValues: { content: { startsOn: localDate(new Date(), tz), days: 3, outings: 'allowed', notes: '' }, sharedWithPatient: true },
  });
  return (
    <Form form={form} onSubmit={(v) => issue({ kind: 'sick_leave', ...v })}>
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField name="content.startsOn" label="À partir du" type="date" required />
        <NumberField name="content.days" label="Nombre de jours" min={1} max={365} required />
        <SelectField
          name="content.outings"
          label="Sorties"
          options={[
            { value: 'allowed', label: 'Sorties autorisées' },
            { value: 'not_allowed', label: 'Sorties non autorisées' },
          ]}
        />
      </div>
      <p className="text-sm text-ink-muted">
        Le motif médical n’est jamais écrit sur l’arrêt (secret médical) : seuls les dates et les sorties le sont.
      </p>
      <TextareaField name="content.notes" label="Mention complémentaire" hint="Facultatif (ex. : prolongation)." rows={2} />
      <CheckboxField name="sharedWithPatient" label={SHARE_LABEL} />
      <Actions onBack={props.onBack} />
    </Form>
  );
}

/** « Dr Karim Benali » rédige : son nom pour les textes préremplis. */
function useAuthorName(): string {
  const user = useCurrentUser();
  const { doctor } = useDoctorContext();
  const own = [user.firstName, user.lastName].filter(Boolean).join(' ');
  return own || (doctor ? `${doctor.firstName} ${doctor.lastName}` : '');
}

const CertificateSchema = shared(CertificateContent);

function CertificateForm(props: FormProps) {
  const issue = useIssue(props);
  const author = useAuthorName();
  const opening = `Je soussigné(e), Dr ${author}, certifie avoir examiné ce jour ${patientDesignation(props.patient)}, ${bornOn(props.patient)}, `;
  const fill = (key: CertificateKey) => ({ title: CERTIFICATES[key].title, body: `${opening}${CERTIFICATES[key].text}` });
  const [preset, setPreset] = useState<CertificateKey>('good_health');
  const form = useZodForm(CertificateSchema, { defaultValues: { content: fill('good_health'), sharedWithPatient: true } });
  return (
    <Form form={form} onSubmit={(v) => issue({ kind: 'certificate', ...v })}>
      <fieldset className="space-y-2">
        <legend className="font-medium">Modèle</legend>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(CERTIFICATES) as CertificateKey[]).map((key) => (
            <Button
              key={key}
              size="sm"
              variant={preset === key ? 'primary' : 'secondary'}
              aria-pressed={preset === key}
              onClick={() => {
                setPreset(key);
                const next = fill(key);
                form.setValue('content.title', next.title);
                form.setValue('content.body', next.body);
              }}
            >
              {CERTIFICATES[key].label}
            </Button>
          ))}
        </div>
        <p className="text-sm text-ink-muted">
          Choisir un modèle remplace le titre et le texte ci-dessous. Relisez et complétez avant d’enregistrer.
        </p>
      </fieldset>
      <TextField name="content.title" label="Titre du certificat" required autoComplete="off" />
      <TextareaField name="content.body" label="Texte" rows={7} required />
      <CheckboxField name="sharedWithPatient" label={SHARE_LABEL} />
      <Actions onBack={props.onBack} />
    </Form>
  );
}

const ReferralSchema = shared(ReferralContent);

function ReferralForm(props: FormProps) {
  const issue = useIssue(props);
  const p = props.patient;
  const form = useZodForm(ReferralSchema, {
    defaultValues: {
      content: {
        recipient: 'Cher(e) confrère,',
        body: `Je vous adresse ${patientDesignation(p)}, ${ageFrom(p.birthDate)} ans, pour avis et prise en charge.\n\n\n\nJe vous remercie et vous prie de croire, cher(e) confrère, à mes sentiments les meilleurs.`,
      },
      sharedWithPatient: true,
    },
  });
  return (
    <Form form={form} onSubmit={(v) => issue({ kind: 'referral', ...v })}>
      <TextField name="content.recipient" label="Destinataire" hint="Ex. : Cher confrère cardiologue, Dr …" required autoComplete="off" />
      <TextareaField name="content.body" label="Lettre" rows={9} required />
      <CheckboxField name="sharedWithPatient" label={SHARE_LABEL} />
      <Actions onBack={props.onBack} />
    </Form>
  );
}
