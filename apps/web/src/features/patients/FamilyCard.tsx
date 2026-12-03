import { FAMILY_RELATIONSHIPS, type FamilyRelationship, LinkGuardianRequest, type PatientDto, RELATIONSHIP_LABELS } from '@cura/shared';
import { UsersRound } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Form, SelectField, TextField, useZodForm } from '@/components/form/form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { ErrorState, errorMessage, Spinner } from '@/components/ui/feedback';
import { fullName, useLinkGuardian, usePatientFamily, useUnlinkGuardian } from './api';

/** « Yasmine est son enfant » : le lien se lit toujours depuis le titulaire du compte. */
const IS_HIS_OR_HER: Record<FamilyRelationship, string> = {
  child: 'son enfant',
  parent: 'son parent',
  spouse: 'son conjoint ou sa conjointe',
  sibling: 'son frère ou sa sœur',
  other: 'un proche',
};
const RELATIONSHIP_OPTIONS = FAMILY_RELATIONSHIPS.map((value) => ({
  value,
  label: `${RELATIONSHIP_LABELS[value]} du titulaire du compte`,
}));

/**
 * Famille : qui gère ce dossier depuis l'application (ex. le papa d'un enfant) et quels proches
 * ce patient gère lui-même. Le rattachement se fait au guichet, identité vérifiée en personne.
 */
export function FamilyCard({ patient, readOnly }: { patient: PatientDto; readOnly: boolean }) {
  const family = usePatientFamily(patient.id);
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <UsersRound className="size-4" aria-hidden />
            Famille
          </span>
        }
        description="Le titulaire d’un compte réserve pour ses proches depuis l’application et reçoit leurs rappels."
      />
      <CardBody className="space-y-5">
        {family.isPending ? (
          <Spinner />
        ) : family.isError ? (
          <ErrorState error={family.error} onRetry={() => void family.refetch()} />
        ) : family.data.managedBy.length === 0 && family.data.manages.length === 0 ? (
          <p className="text-ink-muted">Aucun lien famille pour {patient.firstName}.</p>
        ) : (
          <>
            {family.data.managedBy.length > 0 && (
              <section aria-label="Comptes qui gèrent ce dossier">
                <h3 className="text-sm font-medium text-ink-muted">Dossier géré par</h3>
                <ul className="mt-2 divide-y divide-border">
                  {family.data.managedBy.map((g) => (
                    <GuardianRow
                      key={g.userId}
                      patientId={patient.id}
                      name={g.holder ? fullName(g.holder) : g.email}
                      holderId={g.holder?.id ?? null}
                      email={g.email}
                      userId={g.userId}
                      link={`${patient.firstName} est ${IS_HIS_OR_HER[g.relationship]}.`}
                      readOnly={readOnly}
                    />
                  ))}
                </ul>
              </section>
            )}
            {family.data.manages.length > 0 && (
              <section aria-label="Proches gérés par ce patient">
                <h3 className="text-sm font-medium text-ink-muted">{patient.firstName} gère aussi</h3>
                <ul className="mt-2 divide-y divide-border">
                  {family.data.manages.map((m) => (
                    <li key={m.patient.id} className="py-2">
                      <Link to={`/patients/${m.patient.id}`} className="font-medium text-primary hover:underline">
                        {fullName(m.patient)}
                      </Link>
                      <p className="text-ink-muted">
                        {m.patient.firstName} est {IS_HIS_OR_HER[m.relationship]}.
                      </p>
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
        <p className="truncate text-xs text-ink-subtle">Compte : {props.email}</p>
        {unlink.isError && <p className="text-xs text-danger">{errorMessage(unlink.error)}</p>}
      </div>
      {!props.readOnly &&
        (confirming ? (
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
              Garder
            </Button>
            <Button size="sm" variant="danger" loading={unlink.isPending} onClick={() => unlink.mutate(props.userId)}>
              Confirmer le retrait
            </Button>
          </div>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setConfirming(true)} aria-label={`Retirer le rattachement à ${props.name}`}>
            Retirer
          </Button>
        ))}
    </li>
  );
}

function LinkGuardianForm({ patient }: { patient: PatientDto }) {
  const link = useLinkGuardian(patient.id);
  const [done, setDone] = useState<string | null>(null);
  const form = useZodForm(LinkGuardianRequest, { defaultValues: { email: '', relationship: 'child' } });
  return (
    <div className="border-t border-border pt-4">
      <h3 className="font-medium">Rattacher à un compte famille</h3>
      {done && (
        <Alert tone="success" className="mt-3">
          Dossier rattaché au compte {done}.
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
        <TextField
          name="email"
          label="Email du titulaire du compte"
          hint="La personne qui a l’application et prend les rendez-vous (ex. le parent)."
          type="email"
          autoComplete="off"
          required
        />
        <SelectField name="relationship" label={`${patient.firstName} est…`} options={RELATIONSHIP_OPTIONS} required />
        <div className="flex justify-end">
          <Button type="submit" variant="secondary" loading={form.formState.isSubmitting}>
            Rattacher
          </Button>
        </div>
      </Form>
    </div>
  );
}
