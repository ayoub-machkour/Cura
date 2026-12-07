/**
 * « Intitulé » d'un élément du profil santé, avec des suggestions selon la rubrique :
 * médicaments du Maroc pour les traitements, listes courantes pour le reste (allergies,
 * antécédents, opérations, vaccins). Le texte libre reste possible.
 */
import { HEALTH_ENTRY_LABELS, type HealthEntryKind, LIMITS } from '@cura/shared';
import { useFormContext } from 'react-hook-form';
import { SuggestField } from '@/components/form/SuggestField';
import { type Medication, searchMedications } from '@/features/medications/catalog';
import { useMedicationCatalog } from '@/features/medications/hooks';
import { catalogHint, medicationKey, MedicationOption } from '@/features/medications/MedicationField';
import { type HealthSuggestion, searchHealthSuggestions } from './health-suggestions';

const HINTS: Record<Exclude<HealthEntryKind, 'medication'>, string> = {
  allergy:
    'Tapez le début du mot (médicament, aliment, pollen…) ou la flèche du bas pour voir les plus courantes. Une allergie absente de la liste peut être écrite en entier.',
  condition:
    'Tapez le début du mot ou une abréviation (HTA, BPCO…), ou la flèche du bas pour voir la liste. Un antécédent absent peut être écrit en entier.',
  family_history: 'Tapez le début du mot, ou la flèche du bas pour voir la liste. Un antécédent absent peut être écrit en entier.',
  surgery:
    'Tapez le début du mot (vésicule, hernie, césarienne…), ou la flèche du bas pour voir la liste. Une opération absente peut être écrite en entier.',
  vaccine:
    'Tapez le début du nom, ou la flèche du bas pour voir les vaccins du programme national et des voyages. Un vaccin absent peut être écrit en entier.',
};

/** Ce qui est noté au dossier quand on choisit un traitement dans la liste des médicaments. */
export function treatmentLabel(m: Medication): string {
  return [m.strength ? `${m.name} ${m.strength}` : m.name, m.form].filter(Boolean).join(', ').slice(0, LIMITS.healthLabel.max);
}

export function HealthLabelField({ kind }: { kind: HealthEntryKind }) {
  return kind === 'medication' ? <TreatmentField /> : <ListField kind={kind} />;
}

function TreatmentField() {
  const { setValue } = useFormContext();
  const catalog = useMedicationCatalog();
  const state = catalog.isPending ? 'loading' : catalog.isError ? 'error' : 'ready';
  return (
    <SuggestField<Medication>
      name="label"
      label="Médicament"
      hint={catalogHint(state)}
      required
      suggest={(value) => (catalog.data ? searchMedications(catalog.data, value) : [])}
      optionKey={medicationKey}
      renderOption={(m) => <MedicationOption m={m} />}
      onPick={(m) => setValue('label', treatmentLabel(m), { shouldDirty: true, shouldValidate: true })}
      listLabel={(value) => `Médicaments correspondant à « ${value} »`}
    />
  );
}

function ListField({ kind }: { kind: Exclude<HealthEntryKind, 'medication'> }) {
  const { setValue } = useFormContext();
  // Allergies : les substances de la liste des médicaments s'ajoutent aux suggestions.
  const catalog = useMedicationCatalog(kind === 'allergy');
  const title = HEALTH_ENTRY_LABELS[kind].title.toLowerCase();
  return (
    <SuggestField<HealthSuggestion>
      name="label"
      label="Intitulé"
      hint={HINTS[kind]}
      required
      suggest={(value) => searchHealthSuggestions(kind, value, kind === 'allergy' ? (catalog.data ?? null) : null)}
      optionKey={(s) => `${s.group}|${s.label}`}
      renderOption={(s) => (
        <>
          <span className="font-medium">{s.label}</span>
          <span className="block text-xs text-ink-muted">{s.group}</span>
        </>
      )}
      onPick={(s) => setValue('label', s.label, { shouldDirty: true, shouldValidate: true })}
      listLabel={(value) => (value ? `${HEALTH_ENTRY_LABELS[kind].title} correspondant à « ${value} »` : `Suggestions : ${title}`)}
    />
  );
}
