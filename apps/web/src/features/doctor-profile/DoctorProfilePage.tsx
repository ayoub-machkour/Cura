/**
 * Profil public du médecin et de son cabinet, rempli ici, lu par les patients dans l'application :
 * présentation, langues, couvertures acceptées, diplômes et expériences, adresse et position exacte
 * (boutons d'itinéraire Google Maps et Waze côté patient).
 *
 * Position : le lien « Partager » de Google Maps collé (lien court lu par l'API), des coordonnées, ou la
 * position actuelle du navigateur (au cabinet). Pas de carte intégrée : la vérification se fait d'un clic sur Google Maps.
 */
import {
  CREDENTIAL_KINDS,
  currentYear,
  type CredentialKindValue,
  DOCTOR_LANGUAGES,
  type DoctorDto,
  type DoctorProfileDto,
  type GeoPoint,
  type LocationFromLinkResponse,
  INSURANCES,
  labelsFor,
  LIMITS,
  mapLink,
  parseLocation,
  UpdateDoctorProfileRequest,
} from '@cura/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, Award, Briefcase, ExternalLink, LoaderCircle, LocateFixed, MapPin, Plus, Trash2 } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { useController, useFieldArray, useFormContext } from 'react-hook-form';
import { Form, NumberField, PhoneField, TextareaField, TextField, useZodForm } from '@/components/form/form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { doctorName, useDoctorContext } from '@/features/doctors/doctor-context';
import { useLocale, useText } from '@/i18n';
import { useApi } from '@/lib/api/provider';
import { useCurrentUser } from '@/features/auth/session';
import { PracticeNameForm } from './PracticeNameForm';
import { profileText } from './text';
import { profileKey, useDoctorProfile } from './api';

export function DoctorProfilePage() {
  const { doctor, isLoading } = useDoctorContext();
  if (isLoading) return <Spinner />;
  if (!doctor) return <EmptyState title="Aucun médecin actif" />;
  return <ProfileLoader doctor={doctor} />;
}

function ProfileLoader({ doctor }: { doctor: DoctorDto }) {
  const profile = useDoctorProfile(doctor.id);
  if (profile.isError) return <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />;
  if (profile.isPending) return <Spinner />;
  // Clé : un autre médecin choisi (administrateur) repart d'un formulaire neuf.
  return <ProfileForm key={doctor.id} doctor={doctor} profile={profile.data} />;
}

/** Valeurs du formulaire depuis le profil enregistré (champs vides plutôt que null). */
const toForm = (p: DoctorProfileDto) => ({
  bio: p.bio ?? '',
  languages: p.languages,
  insurances: p.insurances,
  credentials: p.credentials.map((c) => ({ ...c, institution: c.institution ?? '' })),
  cabinet: {
    address: p.cabinet.address ?? '',
    city: p.cabinet.city ?? '',
    accessInfo: p.cabinet.accessInfo ?? '',
    phone: p.cabinet.phone ?? '',
    location: p.cabinet.location,
  },
});

function ProfileForm({ doctor, profile }: { doctor: DoctorDto; profile: DoctorProfileDto }) {
  const t = useText(profileText);
  const api = useApi();
  const qc = useQueryClient();
  const labels = labelsFor(useLocale());
  const user = useCurrentUser();
  const form = useZodForm(UpdateDoctorProfileRequest, { defaultValues: toForm(profile) as never });
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: (body: UpdateDoctorProfileRequest) => api.put<DoctorProfileDto>(`/doctors/${doctor.id}/profile`, body),
    onSuccess: (p) => {
      qc.setQueryData(profileKey(doctor.id), p);
      form.reset(toForm(p) as never);
      setSaved(true);
    },
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold">{t.title}</h1>
        <p className="mt-0.5 text-ink-muted">{t.subtitle(doctorName(doctor))}</p>
      </div>
      <Alert tone="info">{t.rules}</Alert>
      {(user.role === 'admin' || doctor.isTitular) && <PracticeNameForm />}

      <Form
        form={form}
        onSubmit={async (values) => {
          setSaved(false);
          await save.mutateAsync(values);
        }}
        className="space-y-6"
      >
        <Section title={t.presentation}>
          <TextareaField name="bio" label={t.bio} hint={t.bioHint} rows={4} maxLength={LIMITS.doctorBio.max} />
          <Choices name="languages" label={t.languages} options={DOCTOR_LANGUAGES.map((v) => ({ value: v, label: labels.language[v] }))} />
          <Choices name="insurances" label={t.insurances} options={INSURANCES.map((v) => ({ value: v, label: labels.insurance[v] }))} />
        </Section>

        <Career />

        <Section title={t.cabinet}>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              name="cabinet.address"
              label={t.address}
              hint={t.addressHint}
              maxLength={LIMITS.cabinetAddress.max}
              className="sm:col-span-2"
            />
            <TextField name="cabinet.city" label={t.city} maxLength={LIMITS.cabinetCity.max} />
            <PhoneField name="cabinet.phone" label={t.phone} />
            <TextField
              name="cabinet.accessInfo"
              label={t.access}
              hint={t.accessHint}
              maxLength={LIMITS.cabinetAccessInfo.max}
              className="sm:col-span-2"
            />
          </div>
          <LocationField />
        </Section>

        {saved && !form.formState.isDirty && <Alert tone="success">{t.saved}</Alert>}
        <div className="flex justify-end">
          <Button type="submit" loading={form.formState.isSubmitting}>
            {t.save}
          </Button>
        </div>
      </Form>
    </div>
  );
}

function Section({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader title={title} description={description} actions={actions} />
      <div className="space-y-4 p-5">{children}</div>
    </Card>
  );
}

/** Cases à cocher multiples (langues, couvertures) : la valeur est la liste des cases cochées. */
function Choices({ name, label, options }: { name: string; label: string; options: { value: string; label: string }[] }) {
  const { register } = useFormContext();
  return (
    <fieldset>
      <legend className="mb-2 font-medium">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-1.5 has-[:checked]:border-primary has-[:checked]:bg-primary-soft"
          >
            <input type="checkbox" value={o.value} className="size-4 accent-primary" {...register(name)} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Career() {
  const t = useText(profileText);
  const { control } = useFormContext<{ credentials: { kind: CredentialKindValue }[] }>();
  const { fields, append, remove, swap } = useFieldArray({ control, name: 'credentials' });
  const full = fields.length >= LIMITS.credentialsPerDoctor;
  const add = (kind: CredentialKindValue) =>
    append({ kind, title: '', institution: '', startYear: undefined, endYear: undefined } as never, { shouldFocus: true });

  return (
    <Section
      title={t.career}
      description={t.careerHint}
      actions={
        <div className="flex flex-wrap gap-2">
          {CREDENTIAL_KINDS.map((kind) => (
            <Button key={kind} variant="secondary" size="sm" disabled={full} onClick={() => add(kind)}>
              <Plus className="size-3.5" aria-hidden />
              {kind === 'diploma' ? t.addDiploma : t.addExperience}
            </Button>
          ))}
        </div>
      }
    >
      {fields.length === 0 ? (
        <p className="text-ink-muted">{t.noCareer}</p>
      ) : (
        <ol className="space-y-4">
          {fields.map((field, i) => {
            const diploma = field.kind === 'diploma';
            const Icon = diploma ? Award : Briefcase;
            return (
              <li key={field.id} className="rounded-md border border-border p-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-medium">
                    <Icon className="size-4 text-primary" aria-hidden />
                    {diploma ? t.diploma : t.experience}
                  </span>
                  <div className="flex gap-1">
                    {i > 0 && (
                      <Button variant="ghost" size="sm" onClick={() => swap(i, i - 1)} aria-label={`${t.moveUp} (${i + 1})`}>
                        <ArrowUp className="size-3.5" aria-hidden />
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => remove(i)} aria-label={`${t.remove} (${i + 1})`}>
                      <Trash2 className="size-3.5" aria-hidden />
                    </Button>
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    name={`credentials.${i}.title`}
                    label={diploma ? t.diplomaTitle : t.experienceTitle}
                    required
                    maxLength={LIMITS.credentialTitle.max}
                  />
                  <TextField name={`credentials.${i}.institution`} label={t.institution} maxLength={LIMITS.credentialInstitution.max} />
                  {diploma ? (
                    <NumberField
                      name={`credentials.${i}.startYear`}
                      label={t.diplomaYear}
                      min={LIMITS.credentialYear.min}
                      max={currentYear()}
                    />
                  ) : (
                    <div className="grid grid-cols-2 gap-4">
                      <NumberField name={`credentials.${i}.startYear`} label={t.from} min={LIMITS.credentialYear.min} max={currentYear()} />
                      <NumberField
                        name={`credentials.${i}.endYear`}
                        label={t.to}
                        hint={t.toHint}
                        min={LIMITS.credentialYear.min}
                        max={currentYear()}
                      />
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Section>
  );
}

/** Au-delà, la position ne mène pas à la bonne porte. */
const MAX_ACCURACY_METERS = 100;

const fmt = (p: GeoPoint) => `${p.latitude.toFixed(6)}, ${p.longitude.toFixed(6)}`;

/** Position du cabinet : lien Google Maps ou coordonnées collés, ou position actuelle du navigateur. */
function LocationField() {
  const t = useText(profileText);
  const { field } = useController<{ cabinet: { location: GeoPoint | null } }, 'cabinet.location'>({ name: 'cabinet.location' });
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [reading, setReading] = useState(false);
  const api = useApi();
  // Seule la réponse au dernier texte collé compte (le médecin a pu en coller un autre entre-temps).
  const latest = useRef('');
  const location = field.value;

  const found = (point: GeoPoint) => {
    field.onChange(point);
    setText('');
    setProblem(null);
  };

  const apply = async (value: string) => {
    setText(value);
    latest.current = value;
    setReading(false);
    if (value.trim() === '') return setProblem(null);
    const point = parseLocation(value);
    if (point) return found(point);
    if (!/^\s*https:\/\//i.test(value)) return setProblem(t.locationNotFound);
    // Lien de la recherche Google : il mène à une page de résultats, sans la position du lieu.
    if (/^\s*https:\/\/share\.google\//i.test(value)) return setProblem(t.searchLink);
    // Lien de partage (maps.app.goo.gl…) : la position n'y figure pas, l'API suit le lien pour la lire.
    setProblem(null);
    setReading(true);
    const res = await api.post<LocationFromLinkResponse>('/doctors/location-from-link', { url: value.trim() }).catch(() => null);
    if (latest.current !== value) return;
    setReading(false);
    if (res?.location) found(res.location);
    else setProblem(t.linkNotFound);
  };

  const useHere = () => {
    // La position n'est donnée que sur une page sécurisée (https ou localhost).
    if (!window.isSecureContext) return setProblem(t.geoInsecure);
    if (!('geolocation' in navigator)) return setProblem(t.geoFailed);
    setLocating(true);
    const found = (pos: GeolocationPosition) => {
      setLocating(false);
      // Un ordinateur se situe souvent à plusieurs centaines de mètres près : un itinéraire faux.
      if (pos.coords.accuracy > MAX_ACCURACY_METERS) return setProblem(t.geoImprecise(Math.round(pos.coords.accuracy)));
      setProblem(null);
      field.onChange(parseLocation(`${pos.coords.latitude}, ${pos.coords.longitude}`));
    };
    const failed = (err: GeolocationPositionError) => {
      setLocating(false);
      setProblem(err.code === err.PERMISSION_DENIED ? t.geoDenied : t.geoFailed);
    };
    // D'abord la position précise (GPS) ; sans réponse, la position approximative (Wi-Fi, réseau).
    navigator.geolocation.getCurrentPosition(
      found,
      (err) => {
        if (err.code === err.PERMISSION_DENIED) return failed(err);
        navigator.geolocation.getCurrentPosition(found, failed, { enableHighAccuracy: false, timeout: 20_000, maximumAge: 300_000 });
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  return (
    <fieldset className="space-y-3 rounded-md border border-border p-4">
      <legend className="px-1 font-medium">{t.location}</legend>
      <p className="text-xs text-ink-muted">{t.locationHint}</p>

      {location ? (
        <div className="flex flex-wrap items-center gap-3 rounded-md bg-success-soft px-3 py-2 text-success">
          <MapPin className="size-4" aria-hidden />
          <span className="font-medium">{t.located}</span>
          <bdi dir="ltr" className="tabular-nums">
            {fmt(location)}
          </bdi>
          <a
            href={mapLink(location)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium underline"
          >
            {t.check}
            <ExternalLink className="size-3.5" aria-hidden />
          </a>
          <Button variant="ghost" size="sm" className="ms-auto" onClick={() => field.onChange(null)}>
            {t.clearLocation}
          </Button>
        </div>
      ) : (
        <p className="text-warning">{t.noLocation}</p>
      )}

      <div className="flex flex-wrap items-start gap-2">
        <Input
          aria-label={t.locationInput}
          placeholder={t.locationInput}
          dir="ltr"
          value={text}
          onChange={(e) => void apply(e.target.value)}
          className="min-w-64 flex-1"
        />
        <Button variant="secondary" onClick={useHere} loading={locating} title={t.useHereHint}>
          <LocateFixed className="size-4" aria-hidden />
          {t.useHere}
        </Button>
      </div>
      {reading && (
        <p className="flex items-center gap-2 text-xs text-ink-muted" role="status">
          <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
          {t.reading}
        </p>
      )}
      {problem && <p className="text-xs text-danger">{problem}</p>}
    </fieldset>
  );
}
