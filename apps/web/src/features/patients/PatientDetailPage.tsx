import {
  type AppAccessEntry,
  BlockAppAccountRequest,
  type CodeIssuer,
  CreatePatientRequest,
  type DoctorDto,
  type PatientDto,
} from '@cura/shared';
import { ArrowLeft, Ban, CalendarPlus, CalendarX, KeyRound, Pencil } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, useParams } from 'react-router';
import { CheckboxField, Form, TextareaField, useZodForm } from '@/components/form/form';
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
import { labelsFor } from '@cura/shared';
import {
  fullName,
  useAppAccess,
  useBlockAppAccount,
  useCreateInvitation,
  usePatient,
  usePatientAppointments,
  useRevokeAppAccess,
  useUnblockAppAccount,
  useUpdatePatient,
} from './api';
import { DuplicateCard } from '@/features/records/DuplicateCard';
import { FamilyCard } from './FamilyCard';
import { ScheduleDialog, type ScheduleTarget } from '@/features/followups/ScheduleDialog';
import { DocumentsCard } from '@/features/documents/DocumentsCard';
import { ConsultationsCard } from '@/features/consultations/ConsultationsCard';
import { MedicalDocumentsCard } from '@/features/medical-documents/MedicalDocumentsList';
import { InvoicesCard } from '@/features/billing/InvoicesCard';
import { HealthProfileCard } from './HealthProfileCard';
import { MedicalProfileCard } from './MedicalProfileCard';
import { PatientFields } from './PatientForm';
import { useLocale, useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { appointmentText } from '@/features/appointments/text';
import { patientText } from './text';
import { PhoneNumber } from '@/components/ui/phone';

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
  const t = useText(patientText);
  const locale = useLocale();
  const readOnly = user.role === 'intern';
  const { doctor } = useDoctorContext();
  const tz = doctor?.timezone ?? 'UTC';
  const canBook = canDo(user.role, 'book') && doctor !== null;
  const sex = patient.sex ? labelsFor(locale).sex[patient.sex] : undefined;
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Link to=".." relative="path" className="inline-flex items-center gap-1 text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
        {t.title}
      </Link>

      <Card>
        <CardHeader
          title={<span className="text-xl">{fullName(patient)}</span>}
          description={`${t.years(ageFrom(patient.birthDate))}${sex ? ` · ${sex}` : ''}`}
          actions={
            !readOnly && (
              <div className="flex gap-2">
                {canBook && (
                  // Patient au téléphone ou au guichet : rendez-vous en deux clics depuis son dossier.
                  <Button size="sm" onClick={() => setBooking(true)}>
                    <CalendarPlus className="size-3.5" aria-hidden />
                    {t.book}
                  </Button>
                )}
                <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
                  <Pencil className="size-3.5" aria-hidden />
                  {t.edit}
                </Button>
              </div>
            )
          }
        />
        <CardBody>
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
            <Info label={t.birthDate} value={formatBirthDate(patient.birthDate)} />
            <Info label={t.phone} value={<PhoneNumber value={patient.phone} />} />
            <Info label={t.email} value={patient.email} />
            <Info label={t.nationalId} value={patient.nationalId} />
            <Info label={t.coverage} value={patient.coverage && labelsFor(locale).coverage[patient.coverage]} />
          </dl>
        </CardBody>
      </Card>

      {/* Données de santé : le médecin seulement (l'API refuse le secrétariat). */}
      {(user.role === 'doctor' || user.role === 'intern') && (
        <>
          <MedicalProfileCard patientId={patient.id} timezone={tz} readOnly={user.role === 'intern'} />
          <HealthProfileCard patientId={patient.id} timezone={tz} readOnly={user.role === 'intern'} />
          <ConsultationsCard patient={patient} timezone={tz} readOnly={user.role === 'intern'} />
          <MedicalDocumentsCard patient={patient} timezone={tz} readOnly={user.role === 'intern'} />
          <DocumentsCard patientId={patient.id} timezone={tz} readOnly={user.role === 'intern'} />
        </>
      )}

      <Visits patient={patient} canPlan={canDo(user.role, 'book')} />

      {/* Encaissement : secrétariat et médecin (pas le stagiaire). */}
      {user.role !== 'intern' && <InvoicesCard patient={patient} timezone={tz} />}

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

      <Dialog open={editing} onOpenChange={setEditing} title={t.editTitle} size="lg">
        <EditPatientForm patient={patient} onDone={() => setEditing(false)} />
      </Dialog>
    </div>
  );
}

function Info({ label, value }: { label: string; value: ReactNode }) {
  const t = useText(patientText);
  return (
    <div>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className={cn('mt-0.5', !value && 'text-ink-subtle')}>{value ?? t.notProvided}</dd>
    </div>
  );
}

/**
 * Modification : mêmes règles qu'à la création (schéma partagé). Vider un champ facultatif
 * l'efface réellement (null), au lieu de le laisser inchangé.
 */
function EditPatientForm({ patient, onDone }: { patient: PatientDto; onDone: () => void }) {
  const update = useUpdatePatient(patient.id);
  const tc = useText(commonText);
  const form = useZodForm(CreatePatientRequest, {
    defaultValues: {
      firstName: patient.firstName,
      lastName: patient.lastName,
      birthDate: patient.birthDate,
      sex: patient.sex ?? undefined,
      phone: patient.phone,
      email: patient.email ?? '',
      nationalId: patient.nationalId ?? '',
      coverage: patient.coverage ?? undefined,
    },
  });
  return (
    <Form
      form={form}
      onSubmit={async (v) => {
        await update.mutateAsync({
          ...v,
          sex: v.sex ?? null,
          email: v.email ?? null,
          nationalId: v.nationalId ?? null,
          coverage: v.coverage ?? null,
        });
        onDone();
      }}
    >
      <PatientFields />
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="secondary" onClick={onDone}>
          {tc.cancel}
        </Button>
        <Button type="submit" loading={form.formState.isSubmitting}>
          {tc.save}
        </Button>
      </div>
    </Form>
  );
}

/** Rendez-vous du patient ; après une visite, le cabinet peut fixer le contrôle suivant. */
function Visits({ patient, canPlan }: { patient: PatientDto; canPlan: boolean }) {
  const t = useText(patientText);
  const ta = useText(appointmentText);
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
        title={t.appointments}
        actions={
          <div role="tablist" aria-label={t.period} className="flex rounded-md bg-surface-muted p-0.5">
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
                {s === 'upcoming' ? t.upcoming : t.history}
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
        <EmptyState icon={<CalendarX />} title={scope === 'upcoming' ? t.noneUpcoming : t.nonePast} />
      ) : (
        <>
          <ul aria-label={scope === 'upcoming' ? t.upcomingLabel : t.historyLabel} className="divide-y divide-border">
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
                      {types.get(a.appointmentTypeId)?.label ?? t.service}
                      {a.followUpOfId && <Badge tone="info">{t.followUp}</Badge>}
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
                      {t.planFollowUp}
                    </Button>
                  )}
                  <Badge tone={STATUS[a.status].tone}>{ta.status[a.status]}</Badge>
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
  const t = useText(patientText);
  const tz = useDoctorContext().doctor?.timezone ?? 'UTC';
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <KeyRound className="size-4" aria-hidden />
            {t.app}
          </span>
        }
        description={t.appDescription}
      />
      <CardBody className="space-y-3">
        {invitation.data ? (
          <Alert tone="success" title={t.codeTitle}>
            <p className="my-2 font-mono text-2xl font-semibold tracking-widest text-ink">{invitation.data.code}</p>
            <p>{t.codeValid(formatDateShort(invitation.data.expiresAt, tz))}</p>
          </Alert>
        ) : (
          <p className="text-ink-muted">{t.codeExplain}</p>
        )}
        {invitation.isError && <Alert tone="danger">{errorMessage(invitation.error)}</Alert>}
        <Button variant="secondary" loading={invitation.isPending} onClick={() => invitation.mutate()}>
          {invitation.data ? t.newCode : t.generateCode}
        </Button>
        <AccessList patientId={patient.id} timezone={tz} />
      </CardBody>
    </Card>
  );
}

/**
 * Comptes qui accèdent au dossier depuis l'application, avec le code utilisé et qui l'a généré :
 * un accès ouvert avec une adresse que le patient ne reconnaît pas se voit et se retire ici.
 */
function AccessList({ patientId, timezone }: { patientId: string; timezone: string }) {
  const t = useText(patientText);
  const tc = useText(commonText);
  const user = useCurrentUser();
  const access = useAppAccess(patientId);
  const revoke = useRevokeAppAccess(patientId);
  const unblock = useUnblockAppAccount(patientId);
  const [blocking, setBlocking] = useState<AppAccessEntry | null>(null);
  const [blockedMessage, setBlockedMessage] = useState<string | null>(null);
  const canRevoke = user.role === 'doctor';
  const who = (issuer: CodeIssuer | null) => (issuer ? `${issuer.label} (${tc.roles[issuer.role]})` : '?');

  return (
    <section className="space-y-2 border-t border-border pt-3" aria-labelledby="app-access-title">
      <h3 id="app-access-title" className="font-medium">
        {t.accessTitle}
      </h3>
      {access.isPending ? (
        <Spinner />
      ) : access.isError ? (
        <Alert tone="danger">{errorMessage(access.error)}</Alert>
      ) : (
        <>
          {access.data.entries.length === 0 ? (
            <p className="text-ink-muted">{t.accessNone}</p>
          ) : (
            <ul className="divide-y divide-border">
              {access.data.entries.map((entry) => (
                <AccessRow
                  key={entry.userId}
                  entry={entry}
                  timezone={timezone}
                  who={who}
                  canRevoke={canRevoke}
                  revoking={revoke.isPending && revoke.variables === entry.userId}
                  onRevoke={() => revoke.mutate(entry.userId)}
                  onBlock={() => {
                    setBlockedMessage(null);
                    setBlocking(entry);
                  }}
                  unblocking={unblock.isPending && unblock.variables === entry.userId}
                  onUnblock={() => unblock.mutate(entry.userId)}
                />
              ))}
            </ul>
          )}
          {access.data.pendingCode && (
            <p className="text-xs text-ink-muted">
              {t.pending(who(access.data.pendingCode.issuedBy), formatDateShort(access.data.pendingCode.expiresAt, timezone))}
            </p>
          )}
          {revoke.isSuccess && <Alert tone="success">{t.revoked}</Alert>}
          {revoke.isError && <Alert tone="danger">{errorMessage(revoke.error)}</Alert>}
          {blockedMessage && <Alert tone="success">{blockedMessage}</Alert>}
          {unblock.isSuccess && <Alert tone="success">{t.unblocked}</Alert>}
          {unblock.isError && <Alert tone="danger">{errorMessage(unblock.error)}</Alert>}
          <p className="text-xs text-ink-subtle">{t.accessHint}</p>
        </>
      )}
      <Dialog open={blocking !== null} onOpenChange={(o) => !o && setBlocking(null)} title={t.blockTitle} description={t.blockIntro}>
        {blocking && (
          <BlockForm
            patientId={patientId}
            entry={blocking}
            onDone={(deleted) => {
              setBlocking(null);
              setBlockedMessage(t.blockDone(deleted));
            }}
          />
        )}
      </Dialog>
    </section>
  );
}

function BlockForm({ patientId, entry, onDone }: { patientId: string; entry: AppAccessEntry; onDone: (deleted: number) => void }) {
  const t = useText(patientText);
  const block = useBlockAppAccount(patientId);
  const form = useZodForm(BlockAppAccountRequest, { defaultValues: { reason: '', deleteDocuments: false } });
  return (
    <Form
      form={form}
      onSubmit={async (v) => {
        const { deletedDocuments } = await block.mutateAsync({ userId: entry.userId, ...v });
        onDone(deletedDocuments);
      }}
    >
      <p className="font-medium">
        <bdi dir="ltr">{entry.email}</bdi>
      </p>
      <TextareaField name="reason" label={t.blockReason} rows={3} maxLength={300} required />
      <CheckboxField name="deleteDocuments" label={t.blockDeleteDocuments} />
      <div className="flex justify-end">
        <Button type="submit" variant="danger" loading={form.formState.isSubmitting}>
          <Ban className="size-4" aria-hidden />
          {t.blockSubmit}
        </Button>
      </div>
    </Form>
  );
}

function AccessRow(props: {
  entry: AppAccessEntry;
  timezone: string;
  who: (issuer: CodeIssuer | null) => string;
  canRevoke: boolean;
  revoking: boolean;
  onRevoke: () => void;
  onBlock: () => void;
  unblocking: boolean;
  onUnblock: () => void;
}) {
  const { entry, timezone } = props;
  const t = useText(patientText);
  const labels = labelsFor(useLocale());
  const [confirming, setConfirming] = useState(false);
  const date = (iso: string) => formatDateShort(iso, timezone);
  const origin = entry.code
    ? entry.code.issuedBy
      ? t.viaCode(props.who(entry.code.issuedBy), date(entry.code.issuedAt))
      : t.viaCodeUnknown(date(entry.code.issuedAt))
    : t.noCode;
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 py-2">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          {entry.kind === 'own_account' ? t.ownAccount : t.familyAccount(labels.relationship[entry.relationship ?? 'other'])}
          {entry.blocked && <Badge tone="danger">{t.blocked}</Badge>}
        </p>
        <p className="text-sm">
          <bdi dir="ltr">{entry.email}</bdi> · {t.since(date(entry.since))}
        </p>
        <p className="text-xs text-ink-muted">{origin}</p>
        {entry.blocked && <p className="text-xs text-danger">{t.blockedOn(date(entry.blocked.at), entry.blocked.reason)}</p>}
      </div>
      {props.canRevoke && entry.blocked ? (
        <Button size="sm" variant="secondary" loading={props.unblocking} onClick={props.onUnblock} aria-label={t.unblockLabel(entry.email)}>
          {t.unblock}
        </Button>
      ) : (
        props.canRevoke &&
        (confirming ? (
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
              {t.keepAccess}
            </Button>
            <Button size="sm" variant="danger" loading={props.revoking} onClick={props.onRevoke}>
              {t.revokeConfirm}
            </Button>
          </div>
        ) : (
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={props.onBlock} aria-label={t.blockLabel(entry.email)}>
              <Ban className="size-3.5" aria-hidden />
              {t.block}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(true)} aria-label={t.revokeLabel(entry.email)}>
              {t.revoke}
            </Button>
          </div>
        ))
      )}
    </li>
  );
}
