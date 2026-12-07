import { type LetterheadDto, type LetterheadImage, type MedicalDocumentDto, UpdateLetterheadRequest } from '@cura/shared';
import { ImageUp, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Form, SelectField, TextareaField, TextField, useZodForm } from '@/components/form/form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { ErrorState, errorMessage, Spinner } from '@/components/ui/feedback';
import { useCurrentUser } from '@/features/auth/session';
import { useLetterhead, useLetterheadImage, useRemoveLetterheadImage, useUpdateLetterhead, useUploadLetterheadImage } from './api';
import { DocumentSheet } from './DocumentSheet';

const MAX_BYTES = 512 * 1024;

const IMAGES: { image: LetterheadImage; title: string; hint: string }[] = [
  { image: 'logo', title: 'Logo', hint: 'En haut à gauche de chaque document, et dans l’application du patient.' },
  { image: 'stamp', title: 'Cachet', hint: 'Scan ou photo nette de votre cachet, sur fond blanc.' },
  { image: 'signature', title: 'Signature', hint: 'Signez sur une feuille blanche, puis photographiez-la de près.' },
];

/**
 * Papier à en-tête du médecin titulaire : ce qui est imprimé en haut et en bas de ses ordonnances,
 * arrêts, certificats et lettres, avec son logo, son cachet et sa signature. Aperçu immédiat.
 */
export function LetterheadPage() {
  const user = useCurrentUser();
  const doctorId = user.doctorId ?? '';
  const letterhead = useLetterhead(doctorId);
  if (letterhead.isPending) return <Spinner />;
  if (letterhead.isError) return <ErrorState error={letterhead.error} onRetry={() => void letterhead.refetch()} />;
  return <Letterhead letterhead={letterhead.data} />;
}

function Letterhead({ letterhead: l }: { letterhead: LetterheadDto }) {
  const logo = useLetterheadImage(l.doctorId, 'logo', l.hasLogo, l.updatedAt);
  const stamp = useLetterheadImage(l.doctorId, 'stamp', l.hasStamp, l.updatedAt);
  const signature = useLetterheadImage(l.doctorId, 'signature', l.hasSignature, l.updatedAt);
  const urls = { logo: logo.url, stamp: stamp.url, signature: signature.url };
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Papier à en-tête</h1>
        <p className="text-ink-muted">
          Ce qui est imprimé sur vos ordonnances, arrêts de travail, certificats et lettres. Votre nom, votre spécialité, votre numéro
          d’Ordre, l’adresse et le téléphone du cabinet viennent de{' '}
          <Link to="/profil-medecin" className="text-primary underline">
            Profil et cabinet
          </Link>
          .
        </p>
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_auto]">
        <div className="space-y-6">
          <TextsCard letterhead={l} />
          <Card>
            <CardHeader
              title="Logo, cachet et signature"
              description="PNG ou JPG, 512 Ko au plus. Le cachet et la signature ne s’impriment que sur les documents que vous rédigez vous-même ; ils ne sont jamais envoyés aux patients."
            />
            <CardBody className="grid gap-4 sm:grid-cols-3">
              {IMAGES.map((slot) => (
                <ImageSlot key={slot.image} {...slot} doctorId={l.doctorId} url={urls[slot.image]} present={l[presentKey(slot.image)]} />
              ))}
            </CardBody>
          </Card>
        </div>
        <Card className="overflow-hidden">
          <CardHeader title="Aperçu" description={`Ordonnance d’exemple, format ${l.paperSize}`} />
          <div className="bg-surface-muted p-4">
            {/* Feuille à l'échelle réelle, réduite pour tenir à l'écran. */}
            <div className={l.paperSize === 'A4' ? 'h-[620px] w-[438px] overflow-hidden' : 'h-[620px] w-[437px] overflow-hidden'}>
              <div className={l.paperSize === 'A4' ? 'origin-top-left scale-[0.55]' : 'origin-top-left scale-[0.78]'}>
                <DocumentSheet letterhead={l} document={sample(l)} images={urls} className="shadow-card" />
              </div>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}

const presentKey = (image: LetterheadImage): 'hasLogo' | 'hasStamp' | 'hasSignature' =>
  image === 'logo' ? 'hasLogo' : image === 'stamp' ? 'hasStamp' : 'hasSignature';

function TextsCard({ letterhead: l }: { letterhead: LetterheadDto }) {
  const update = useUpdateLetterhead(l.doctorId);
  const [saved, setSaved] = useState(false);
  const form = useZodForm(UpdateLetterheadRequest, {
    defaultValues: {
      titleLines: l.titleLines ?? '',
      arabicLines: l.arabicLines ?? '',
      inpe: l.inpe ?? '',
      footer: l.footer ?? '',
      paperSize: l.paperSize,
      registrationNumber: l.registrationNumber,
    },
  });
  return (
    <Card>
      <CardHeader title="Textes de l’en-tête" />
      <CardBody>
        <Form
          form={form}
          onSubmit={async (body) => {
            setSaved(false);
            await update.mutateAsync(body);
            setSaved(true);
          }}
        >
          <TextareaField
            name="titleLines"
            label="Titres et diplômes"
            hint="Une ligne par titre, sous votre nom. Ex. : Lauréat de la Faculté de médecine de Rabat."
            rows={3}
          />
          <TextareaField
            name="arabicLines"
            label="Bloc en arabe"
            hint="À droite de l’en-tête, une ligne par ligne. Facultatif."
            rows={3}
            dir="rtl"
            lang="ar"
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              name="registrationNumber"
              label="N° d’inscription à l’Ordre des médecins"
              hint="Numéro inscrit sur votre carte de l’Ordre (CNOM). Imprimé sous votre nom sur chaque document."
              required
              autoComplete="off"
            />
            <TextField
              name="inpe"
              label="Numéro INPE"
              hint="Identifiant National des Professionnels de Santé, attribué par le ministère de la Santé (sur votre attestation INPE ou vos feuilles de soins CNSS / AMO). Facultatif, 6 à 12 chiffres."
              inputMode="numeric"
              autoComplete="off"
            />
            <SelectField
              name="paperSize"
              label="Format du papier"
              options={[
                { value: 'A5', label: 'A5 (demi-feuille, format habituel des ordonnances)' },
                { value: 'A4', label: 'A4 (feuille entière)' },
              ]}
            />
          </div>
          <TextField name="footer" label="Pied de page" hint="Ex. : Sur rendez-vous, du lundi au samedi." autoComplete="off" />
          {saved && <Alert tone="success">En-tête enregistré : il s’applique aux prochains documents imprimés.</Alert>}
          <div className="flex justify-end">
            <Button type="submit" loading={form.formState.isSubmitting}>
              Enregistrer l’en-tête
            </Button>
          </div>
        </Form>
      </CardBody>
    </Card>
  );
}

function ImageSlot(props: { doctorId: string; image: LetterheadImage; title: string; hint: string; url: string | null; present: boolean }) {
  const upload = useUploadLetterheadImage(props.doctorId);
  const remove = useRemoveLetterheadImage(props.doctorId);
  const [error, setError] = useState<string | null>(null);
  const inputId = `letterhead-${props.image}`;
  const pick = (file: File | undefined) => {
    setError(null);
    if (!file) return;
    const type = /\.png$/i.test(file.name) ? 'image/png' : /\.jpe?g$/i.test(file.name) ? 'image/jpeg' : null;
    if (!type) return setError('Formats acceptés : PNG ou JPG.');
    if (file.size > MAX_BYTES) return setError('Image trop lourde : 512 Ko au plus.');
    upload.mutate({ image: props.image, file: new File([file], file.name, { type }) }, { onError: (e) => setError(errorMessage(e)) });
  };
  return (
    <section aria-labelledby={`${inputId}-title`} className="space-y-2">
      <h3 id={`${inputId}-title`} className="font-medium">
        {props.title}
      </h3>
      <div className="flex h-28 items-center justify-center rounded-md border border-dashed border-border-strong bg-white">
        {props.url ? (
          <img src={props.url} alt={`${props.title} actuel`} className="max-h-24 max-w-full object-contain" />
        ) : (
          <span className="text-sm text-ink-subtle">{props.present ? 'Chargement…' : 'Aucune image'}</span>
        )}
      </div>
      <p className="text-xs text-ink-muted">{props.hint}</p>
      <label
        htmlFor={inputId}
        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-border-strong px-3 text-xs font-medium hover:bg-surface-muted"
      >
        <ImageUp className="size-3.5" aria-hidden />
        {props.present ? `Remplacer le ${props.title.toLowerCase()}` : `Choisir le ${props.title.toLowerCase()}`}
      </label>
      <input
        id={inputId}
        type="file"
        accept=".png,.jpg,.jpeg,image/png,image/jpeg"
        className="sr-only"
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {props.present && (
        <Button
          size="sm"
          variant="ghost"
          loading={remove.isPending}
          onClick={() => remove.mutate(props.image, { onError: (e) => setError(errorMessage(e)) })}
        >
          <Trash2 className="size-3.5" aria-hidden />
          Retirer le {props.title.toLowerCase()}
        </Button>
      )}
      {upload.isPending && <p className="text-xs text-ink-muted">Envoi…</p>}
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

/** Ordonnance d'exemple pour l'aperçu (aucune donnée réelle). */
function sample(l: LetterheadDto): MedicalDocumentDto {
  return {
    id: '00000000-0000-4000-8000-000000000000',
    patientId: '00000000-0000-4000-8000-000000000000',
    doctorId: l.doctorId,
    consultationId: null,
    kind: 'prescription',
    issuedOn: new Date().toISOString().slice(0, 10),
    sharedWithPatient: false,
    patient: { firstName: 'Prénom', lastName: 'Nom du patient', birthDate: '1990-01-01', sex: null },
    author: { name: `${l.firstName} ${l.lastName}`, asReplacement: false },
    cancelled: null,
    canCancel: false,
    verificationCode: 'EXEMPLE0000000AB',
    createdAt: new Date().toISOString(),
    content: {
      items: [
        { medication: 'Amoxicilline', dosage: '1 g', instructions: '1 comprimé matin et soir', duration: '7 jours' },
        { medication: 'Paracétamol', dosage: '1 g', instructions: 'Si douleur ou fièvre, 3 fois par jour au plus', duration: null },
      ],
      notes: 'Exemple : seule la mise en page compte ici.',
    },
  };
}
