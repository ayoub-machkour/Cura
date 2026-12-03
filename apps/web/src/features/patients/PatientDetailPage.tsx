import { CreatePatientRequest, type DoctorDto, type PatientDto } from '@cura/shared';
import { ArrowLeft, CalendarPlus, CalendarX, KeyRound, Pencil } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Form, useZodForm } from '@/components/form/form';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, ErrorState, errorMessage, Spinner } from '@/components/ui/feedback';
import { LoadMore } from '@/components/ui/load-more';
import { canDo, useAppointmentTypeMap } from '@/features/appointments/api';
import { STATUS } from '@/features/appointments/status';
import { useCurrentUser } from '@/features/auth/session';
import { doctorName, useDoctorContext } from '@/features/doctors/doctor-context';
import { cn } from '@/lib/cn';
import { ageFrom, formatBirthDate, formatDateShort, formatTime } from '@cura/shared';
import { formatPhone, SEX_LABELS } from '@cura/shared';
import { fullName, useCreateInvitation, usePatient, usePatientAppointments, useUpdatePatient } from './api';
import { DuplicateCard } from '@/features/records/DuplicateCard';
import { FamilyCard } from './FamilyCard';
import { ScheduleDialog, type ScheduleTarget } from '@/features/followups/ScheduleDialog';
import { DocumentsCard } from '@/features/documents/DocumentsCard';
import { HealthProfileCard } from './HealthProfileCard';
import { MedicalProfileCard } from './MedicalProfileCard';
import { PatientFields } from './PatientForm';

export function PatientDetailPage() {
  const { id = '' } = useParams();
  const patient = usePatient(id);
  if (patient.isPending) return <Spinner />;
  if (patient.isError) return <ErrorState error={patient.error} onRetry={() => void patient.refetch()} />;
  return <PatientRecord patient={patient.data} />;
}

function PatientRecord({ patient }: { patient: PatientDto }) {
  const [editing, setEditing] = useState(false);
  const [booking, setBooking] = useState(false);
  const user = useCurrentUser();
  const readOnly = user.role === 'intern';
  const { doctor } = useDoctorContext();
  const tz = doctor?.timezone ?? 'UTC';
  const canBook = canDo(user.role, 'book') && doctor !== null;
  const sex = patient.sex ? SEX_LABELS[patient.sex] : undefined;
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Link to=".." relative="path" className="inline-flex items-center gap-1 text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden />
        Patients
      </Link>

      <Card>
        <CardHeader
          title={<span className="text-xl">{fullName(patient)}</span>}
          description={`${ageFrom(patient.birthDate)} ans${sex ? ` · ${sex}` : ''}`}
          actions={
            !readOnly && (
              <div className="flex gap-2">
                {canBook && (
                  // Patient au téléphone ou au guichet : rendez-vous en deux clics depuis son dossier.
                  <Button size="sm" onClick={() => setBooking(true)}>
                    <CalendarPlus className="size-3.5" aria-hidden />
                    Prendre rendez-vous
                  </Button>
                )}
                <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
                  <Pencil className="size-3.5" aria-hidden />
                  Modifier
                </Button>
              </div>
            )
          }
        />
        <CardBody>
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
            <Info label="Date de naissance" value={formatBirthDate(patient.birthDate)} />
            <Info label="Téléphone" value={formatPhone(patient.phone)} />
            <Info label="Email" value={patient.email} />
            <Info label="N° CIN" value={patient.nationalId} />
          </dl>
        </CardBody>
      </Card>

      {/* Données de santé : le médecin seulement (l'API refuse le secrétariat et l'admin). */}
      {(user.role === 'doctor' || user.role === 'intern') && (
        <>
          <MedicalProfileCard patientId={patient.id} timezone={tz} readOnly={user.role === 'intern'} />
          <HealthProfileCard patientId={patient.id} timezone={tz} readOnly={user.role === 'intern'} />
          <DocumentsCard patientId={patient.id} timezone={tz} readOnly={user.role === 'intern'} />
        </>
      )}

      <Visits patient={patient} canPlan={canDo(user.role, 'book')} />

      {/* Stagiaire : consultation seulement (l'API refuse aussi ces actions). */}
      {readOnly ? (
        <FamilyCard patient={patient} readOnly />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <FamilyCard patient={patient} readOnly={false} />
          <AppAccessCard patient={patient} />
          <DuplicateCard patient={patient} />
        </div>
      )}

      {doctor && (
        <ScheduleDialog
          doctor={doctor}
          target={booking ? { patientId: patient.id, patientName: fullName(patient) } : null}
          onClose={() => setBooking(false)}
        />
      )}

      <Dialog open={editing} onOpenChange={setEditing} title="Modifier le dossier" size="lg">
        <EditPatientForm patient={patient} onDone={() => setEditing(false)} />
      </Dialog>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className={cn('mt-0.5', !value && 'text-ink-subtle')}>{value ?? 'Non renseigné'}</dd>
    </div>
  );
}

/**
 * Modification : mêmes règles qu'à la création (schéma partagé). Vider un champ facultatif
 * l'efface réellement (null), au lieu de le laisser inchangé.
 */
function EditPatientForm({ patient, onDone }: { patient: PatientDto; onDone: () => void }) {
  const update = useUpdatePatient(patient.id);
  const form = useZodForm(CreatePatientRequest, {
    defaultValues: {
      firstName: patient.firstName,
      lastName: patient.lastName,
      birthDate: patient.birthDate,
      sex: patient.sex ?? undefined,
      phone: patient.phone,
      email: patient.email ?? '',
      nationalId: patient.nationalId ?? '',
    },
  });
  return (
    <Form
      form={form}
      onSubmit={async (v) => {
        await update.mutateAsync({ ...v, sex: v.sex ?? null, email: v.email ?? null, nationalId: v.nationalId ?? null });
        onDone();
      }}
    >
      <PatientFields />
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="secondary" onClick={onDone}>
          Annuler
        </Button>
        <Button type="submit" loading={form.formState.isSubmitting}>
          Enregistrer
        </Button>
      </div>
    </Form>
  );
}

/** Rendez-vous du patient ; après une visite, le cabinet peut fixer le contrôle suivant. */
function Visits({ patient, canPlan }: { patient: PatientDto; canPlan: boolean }) {
  const [scope, setScope] = useState<'upcoming' | 'past'>('upcoming');
  const [followUp, setFollowUp] = useState<{ target: ScheduleTarget; doctor: DoctorDto } | null>(null);
  const visits = usePatientAppointments(patient.id, scope);
  const types = useAppointmentTypeMap(null);
  const { doctors } = useDoctorContext();
  const doctorById = new Map(doctors.map((d) => [d.id, d]));
  const items = visits.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <Card>
      <CardHeader
        title="Rendez-vous"
        actions={
          <div role="tablist" aria-label="Période" className="flex rounded-md bg-surface-muted p-0.5">
            {(['upcoming', 'past'] as const).map((s) => (
              <button
                key={s}
                role="tab"
                type="button"
                aria-selected={scope === s}
                onClick={() => setScope(s)}
                className={cn(
                  'cursor-pointer rounded px-3 py-1 text-xs font-medium text-ink-muted',
                  scope === s && 'bg-surface text-ink shadow-card',
                )}
              >
                {s === 'upcoming' ? 'À venir' : 'Historique'}
              </button>
            ))}
          </div>
        }
      />
      {visits.isError ? (
        <ErrorState error={visits.error} onRetry={() => void visits.refetch()} />
      ) : visits.isPending ? (
        <Spinner />
      ) : items.length === 0 ? (
        <EmptyState icon={<CalendarX />} title={scope === 'upcoming' ? 'Aucun rendez-vous à venir' : 'Aucune visite passée'} />
      ) : (
        <>
          <ul aria-label={scope === 'upcoming' ? 'Rendez-vous à venir' : 'Historique des visites'} className="divide-y divide-border">
            {items.map((a) => {
              const doctor = doctorById.get(a.doctorId);
              const tz = doctor?.timezone ?? 'UTC';
              return (
                <li key={a.id} className="flex items-center gap-4 px-5 py-3">
                  <span className="w-36 shrink-0 tabular-nums">
                    {formatDateShort(a.startsAt, tz)} <span className="text-ink-muted">{formatTime(a.startsAt, tz)}</span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 truncate">
                      {types.get(a.appointmentTypeId)?.label ?? 'Soin'}
                      {a.followUpOfId && <Badge tone="info">Contrôle</Badge>}
                    </p>
                    <p className="text-xs text-ink-muted">{doctor ? doctorName(doctor) : ''}</p>
                  </div>
                  {canPlan && doctor && a.status === 'completed' && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setFollowUp({
                          doctor,
                          target: {
                            patientId: patient.id,
                            patientName: fullName(patient),
                            followUpOf: { appointmentId: a.id, appointmentTypeId: a.appointmentTypeId },
                          },
                        })
                      }
                    >
                      Planifier un contrôle
                    </Button>
                  )}
                  <Badge tone={STATUS[a.status].tone}>{STATUS[a.status].label}</Badge>
                </li>
              );
            })}
          </ul>
          <LoadMore hasMore={visits.hasNextPage} loading={visits.isFetchingNextPage} onLoad={() => void visits.fetchNextPage()} />
        </>
      )}
      {followUp && <ScheduleDialog doctor={followUp.doctor} target={followUp.target} onClose={() => setFollowUp(null)} />}
    </Card>
  );
}

/** Code d'activation de l'application mobile : le patient retrouve tout son historique. */
function AppAccessCard({ patient }: { patient: PatientDto }) {
  const invitation = useCreateInvitation(patient.id);
  const tz = useDoctorContext().doctor?.timezone ?? 'UTC';
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <KeyRound className="size-4" aria-hidden />
            Application patient
          </span>
        }
        description="Facultatif : un patient peut aussi s’inscrire seul, son dossier sera rapproché."
      />
      <CardBody className="space-y-3">
        {invitation.data ? (
          <Alert tone="success" title="Code à remettre au patient">
            <p className="my-2 font-mono text-2xl font-semibold tracking-widest text-ink">{invitation.data.code}</p>
            <p>
              Valable jusqu’au {formatDateShort(invitation.data.expiresAt, tz)}. Il ne sera plus affiché : notez-le ou remettez-le
              maintenant.
            </p>
          </Alert>
        ) : (
          <p className="text-ink-muted">
            Le patient saisit ce code avec sa date de naissance dans l’application Cura pour activer son compte.
          </p>
        )}
        {invitation.isError && <Alert tone="danger">{errorMessage(invitation.error)}</Alert>}
        <Button variant="secondary" loading={invitation.isPending} onClick={() => invitation.mutate()}>
          {invitation.data ? 'Générer un nouveau code' : 'Générer un code d’activation'}
        </Button>
      </CardBody>
    </Card>
  );
}
