import {
  ACTIVITY_LABELS,
  ALCOHOL_LABELS,
  bodyMassIndex,
  CONDITION_STATUS_LABELS,
  CONDITION_STATUSES,
  FAMILY_RELATIVE_LABELS,
  FAMILY_RELATIVES,
  formatDateShort,
  formatHealthDate,
  HEALTH_ENTRY_LABELS,
  type HealthEntryDto,
  type HealthEntryKind,
  HealthEntryRequest,
  type HealthProfileDto,
  TOBACCO_LABELS,
} from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, Lock, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Form, FormError, NumberField, SelectField, TextareaField, useZodForm } from '@/components/form/form';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { ErrorState, Spinner } from '@/components/ui/feedback';
import { useApi } from '@/lib/api/provider';
import { keys } from '@/lib/query-keys';
import { HealthLabelField } from './HealthLabelField';

/** Ordre de lecture pour le médecin : ce qui peut mettre en danger d'abord. */
const SECTIONS: readonly HealthEntryKind[] = ['allergy', 'condition', 'medication', 'surgery', 'family_history', 'vaccine'];
const STATUS_TONE = { active: 'warning', remission: 'info', resolved: 'neutral' } as const;
const STATUS_OPTIONS = CONDITION_STATUSES.map((s) => ({ value: s, label: CONDITION_STATUS_LABELS[s] }));
const RELATIVE_OPTIONS = FAMILY_RELATIVES.map((r) => ({ value: r, label: FAMILY_RELATIVE_LABELS[r] }));
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => ({
  value: String(i + 1),
  label: new Intl.DateTimeFormat('fr-FR', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, i, 15))),
}));
// Le formulaire part de null (non précisé) : '' comme null restent null, jamais Number(null) = 0.
const emptyToNull = { setValueAs: (v: string | null) => (v === '' || v == null ? null : v) };
const monthOrNull = { setValueAs: (v: string | number | null) => (v === '' || v == null ? null : Number(v)) };

/**
 * Profil santé renseigné par le patient (application) ou le médecin : antécédents, traitements,
 * allergies, antécédents familiaux, opérations, vaccins, habitudes de vie et mesures.
 * Réservé au médecin (et au stagiaire en lecture) ; l'API refuse tout autre rôle.
 */
export function HealthProfileCard({ patientId, timezone, readOnly = false }: { patientId: string; timezone: string; readOnly?: boolean }) {
  const api = useApi();
  const [adding, setAdding] = useState<HealthEntryKind | null>(null);
  const health = useQuery({
    queryKey: keys.healthProfile(patientId),
    queryFn: ({ signal }) => api.get<HealthProfileDto>(`/patients/${patientId}/health`, undefined, signal),
    // Données de santé : pas de conservation en cache au-delà de l'écran.
    gcTime: 0,
  });

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <ClipboardList className="size-4 text-primary" aria-hidden />
            Profil santé
          </span>
        }
        description={
          <span className="inline-flex items-center gap-1">
            <Lock className="size-3" aria-hidden />
            Renseigné par le patient ou le médecin
          </span>
        }
      />
      {health.isPending ? (
        <Spinner />
      ) : health.isError ? (
        <ErrorState error={health.error} onRetry={() => void health.refetch()} />
      ) : (
        <CardBody className="space-y-6">
          <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
            {SECTIONS.map((kind) => (
              <Section
                key={kind}
                kind={kind}
                patientId={patientId}
                entries={health.data.entries.filter((e) => e.kind === kind)}
                readOnly={readOnly}
                onAdd={() => setAdding(kind)}
              />
            ))}
          </div>
          <Summary profile={health.data} timezone={timezone} />
        </CardBody>
      )}
      <Dialog
        open={adding !== null}
        onOpenChange={(open) => !open && setAdding(null)}
        title={adding ? HEALTH_ENTRY_LABELS[adding].add : ''}
      >
        {adding && <EntryForm patientId={patientId} kind={adding} onDone={() => setAdding(null)} />}
      </Dialog>
    </Card>
  );
}

function Section({
  kind,
  patientId,
  entries,
  readOnly,
  onAdd,
}: {
  kind: HealthEntryKind;
  patientId: string;
  entries: HealthEntryDto[];
  readOnly: boolean;
  onAdd: () => void;
}) {
  const { title, add } = HEALTH_ENTRY_LABELS[kind];
  return (
    <section aria-label={title}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-ink-muted">{title}</h3>
        {!readOnly && (
          <Button variant="ghost" size="sm" onClick={onAdd} aria-label={add}>
            <Plus className="size-3.5" aria-hidden />
            Ajouter
          </Button>
        )}
      </div>
      {entries.length === 0 ? (
        <p className="mt-1 text-sm text-ink-subtle">Non renseigné</p>
      ) : (
        <ul className="mt-1 divide-y divide-border">
          {entries.map((e) => (
            <EntryRow key={e.id} entry={e} patientId={patientId} readOnly={readOnly} />
          ))}
        </ul>
      )}
    </section>
  );
}

function EntryRow({ entry: e, patientId, readOnly }: { entry: HealthEntryDto; patientId: string; readOnly: boolean }) {
  const api = useApi();
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => api.delete<void>(`/patients/${patientId}/health/entries/${e.id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.healthProfile(patientId) }),
  });
  const when = formatHealthDate(e.year, e.month);
  return (
    <li className="flex items-start justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          <span className={e.kind === 'allergy' ? 'text-danger' : undefined}>{e.label}</span>
          {e.status && <Badge tone={STATUS_TONE[e.status]}>{CONDITION_STATUS_LABELS[e.status]}</Badge>}
          {e.relative && <Badge>{FAMILY_RELATIVE_LABELS[e.relative]}</Badge>}
        </p>
        {(when || e.detail) && <p className="text-xs text-ink-muted">{[when, e.detail].filter(Boolean).join(' · ')}</p>}
      </div>
      {!readOnly &&
        (confirming ? (
          <div className="flex shrink-0 gap-1">
            <Button variant="danger" size="sm" loading={remove.isPending} onClick={() => remove.mutate()}>
              Retirer
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              Garder
            </Button>
          </div>
        ) : (
          <Button variant="ghost" size="sm" aria-label={`Retirer ${e.label}`} onClick={() => setConfirming(true)}>
            <Trash2 className="size-3.5" aria-hidden />
          </Button>
        ))}
    </li>
  );
}

/** Habitudes de vie et dernière mesure (avec l'IMC). */
function Summary({ profile: { lifestyle, measurements }, timezone }: { profile: HealthProfileDto; timezone: string }) {
  const lastHeight = measurements.find((m) => m.heightCm !== null);
  const lastWeight = measurements.find((m) => m.weightKg !== null);
  const bmi = bodyMassIndex(lastHeight?.heightCm ?? null, lastWeight?.weightKg ?? null);
  const items = [
    { label: 'Tabac', value: lifestyle.tobacco && TOBACCO_LABELS[lifestyle.tobacco] },
    { label: 'Alcool', value: lifestyle.alcohol && ALCOHOL_LABELS[lifestyle.alcohol] },
    { label: 'Activité physique', value: lifestyle.activity && ACTIVITY_LABELS[lifestyle.activity] },
    { label: 'Taille', value: lastHeight && `${formatNumber(lastHeight.heightCm!)} cm` },
    {
      label: 'Poids',
      value: lastWeight && `${formatNumber(lastWeight.weightKg!)} kg (${formatDateShort(`${lastWeight.measuredOn}T12:00:00Z`, timezone)})`,
    },
    { label: 'IMC', value: bmi && formatNumber(bmi) },
  ];
  return (
    <dl className="grid gap-x-6 gap-y-3 border-t border-border pt-4 sm:grid-cols-3">
      {items.map((i) => (
        <div key={i.label}>
          <dt className="text-xs text-ink-muted">{i.label}</dt>
          <dd className="mt-0.5">{i.value || <span className="text-ink-subtle">Non renseigné</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

const formatNumber = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 });

function EntryForm({ patientId, kind, onDone }: { patientId: string; kind: HealthEntryKind; onDone: () => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: HealthEntryRequest) => api.post<HealthEntryDto>(`/patients/${patientId}/health/entries`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.healthProfile(patientId) }),
  });
  const form = useZodForm(HealthEntryRequest, {
    defaultValues: { kind, label: '', year: null, month: null, status: kind === 'condition' ? 'active' : null, relative: null, detail: '' },
  });
  return (
    <Form
      form={form}
      onSubmit={async (values) => {
        await save.mutateAsync(values);
        onDone();
      }}
    >
      <FormError />
      <HealthLabelField kind={kind} />
      {kind === 'condition' && <SelectField name="status" label="État actuel" options={STATUS_OPTIONS} rules={emptyToNull} />}
      {kind === 'family_history' && (
        <SelectField name="relative" label="Membre de la famille" options={RELATIVE_OPTIONS} placeholder="Choisir" rules={emptyToNull} />
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField name="month" label="Mois" options={MONTH_OPTIONS} placeholder="Non précisé" rules={monthOrNull} />
        <NumberField name="year" label="Année" placeholder="ex. 2019" />
      </div>
      <TextareaField name="detail" label="Précisions" hint="500 caractères maximum" rows={3} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          Annuler
        </Button>
        <Button type="submit" loading={form.formState.isSubmitting}>
          Ajouter
        </Button>
      </div>
    </Form>
  );
}
