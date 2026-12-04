import { FAMILY_RELATIONSHIPS, labelsFor, LinkGuardianRequest, type PatientDto } from '@cura/shared';
import { UsersRound } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Form, SelectField, TextField, useZodForm } from '@/components/form/form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { ErrorState, errorMessage, Spinner } from '@/components/ui/feedback';
import { fullName, useLinkGuardian, usePatientFamily, useUnlinkGuardian } from './api';
import { useLocale, useText } from '@/i18n';
import { patientText } from './text';

// « Yasmine est son enfant » : le lien se lit toujours depuis le titulaire du compte (patientText.isHisOrHer).

/**
 * Famille : qui gère ce dossier depuis l'application (ex. le papa d'un enfant) et quels proches
 * ce patient gère lui-même. Le rattachement se fait au guichet, identité vérifiée en personne.
 */
export function FamilyCard({ patient, readOnly }: { patient: PatientDto; readOnly: boolean }) {
  const family = usePatientFamily(patient.id);
  const t = useText(patientText);
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <UsersRound className="size-4" aria-hidden />
            {t.family}
          </span>
        }
        description={t.familyDescription}
      />
      <CardBody className="space-y-5">
        {family.isPending ? (
          <Spinner />
        ) : family.isError ? (
          <ErrorState error={family.error} onRetry={() => void family.refetch()} />
        ) : family.data.managedBy.length === 0 && family.data.manages.length === 0 ? (
          <p className="text-ink-muted">{t.noFamily(patient.firstName)}</p>
        ) : (
          <>
            {family.data.managedBy.length > 0 && (
              <section aria-label={t.managedByLabel}>
                <h3 className="text-sm font-medium text-ink-muted">{t.managedBy}</h3>
                <ul className="mt-2 divide-y divide-border">
                  {family.data.managedBy.map((g) => (
                    <GuardianRow
                      key={g.userId}
                      patientId={patient.id}
                      name={g.holder ? fullName(g.holder) : g.email}
                      holderId={g.holder?.id ?? null}
                      email={g.email}
                      userId={g.userId}
                      link={t.isHisOrHer(patient.firstName, g.relationship)}
                      readOnly={readOnly}
                    />
                  ))}
                </ul>
              </section>
            )}
            {family.data.manages.length > 0 && (
              <section aria-label={t.managesLabel}>
                <h3 className="text-sm font-medium text-ink-muted">{t.manages(patient.firstName)}</h3>
                <ul className="mt-2 divide-y divide-border">
                  {family.data.manages.map((m) => (
                    <li key={m.patient.id} className="py-2">
                      <Link to={`/patients/${m.patient.id}`} className="font-medium text-primary hover:underline">
                        {fullName(m.patient)}
                      </Link>
                      <p className="text-ink-muted">{t.isHisOrHer(m.patient.firstName, m.relationship)}</p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
        {!readOnly && <LinkGuardianForm patient={patient} />}
      </CardBody>
    </Card>
  );
}

function GuardianRow(props: {
  patientId: string;
  userId: string;
  name: string;
  email: string;
  holderId: string | null;
  link: string;
  readOnly: boolean;
}) {
  const unlink = useUnlinkGuardian(props.patientId);
  const t = useText(patientText);
  const [confirming, setConfirming] = useState(false);
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 py-2">
      <div className="min-w-0">
        {props.holderId ? (
          <Link to={`/patients/${props.holderId}`} className="font-medium text-primary hover:underline">
            {props.name}
          </Link>
        ) : (
          <span className="font-medium">{props.name}</span>
        )}
        <p className="text-ink-muted">{props.link}</p>
        <p className="truncate text-xs text-ink-subtle">{t.account(props.email)}</p>
        {unlink.isError && <p className="text-xs text-danger">{errorMessage(unlink.error)}</p>}
      </div>
      {!props.readOnly &&
        (confirming ? (
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
              {t.keep}
            </Button>
            <Button size="sm" variant="danger" loading={unlink.isPending} onClick={() => unlink.mutate(props.userId)}>
              {t.confirmRemoval}
            </Button>
          </div>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setConfirming(true)} aria-label={t.removeLink(props.name)}>
            {t.remove}
          </Button>
        ))}
    </li>
  );
}

function LinkGuardianForm({ patient }: { patient: PatientDto }) {
  const link = useLinkGuardian(patient.id);
  const t = useText(patientText);
  const labels = labelsFor(useLocale());
  const options = FAMILY_RELATIONSHIPS.map((value) => ({ value, label: t.ofHolder(labels.relationship[value]) }));
  const [done, setDone] = useState<string | null>(null);
  const form = useZodForm(LinkGuardianRequest, { defaultValues: { email: '', relationship: 'child' } });
  return (
    <div className="border-t border-border pt-4">
      <h3 className="font-medium">{t.linkTitle}</h3>
      {done && (
        <Alert tone="success" className="mt-3">
          {t.linked(done)}
        </Alert>
      )}
      <Form
        form={form}
        className="mt-3"
        onSubmit={async (values) => {
          await link.mutateAsync(values);
          setDone(values.email);
          form.reset({ email: '', relationship: 'child' });
        }}
      >
        <TextField name="email" label={t.holderEmail} hint={t.holderHint} type="email" autoComplete="off" required />
        <SelectField name="relationship" label={t.is(patient.firstName)} options={options} required />
        <div className="flex justify-end">
          <Button type="submit" variant="secondary" loading={form.formState.isSubmitting}>
            {t.link}
          </Button>
        </div>
      </Form>
    </div>
  );
}
