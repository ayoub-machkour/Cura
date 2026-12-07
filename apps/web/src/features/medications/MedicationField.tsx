/**
 * Champ « Médicament » de l'ordonnance avec la liste des médicaments du Maroc : on tape le début
 * du nom commercial ou de la DCI, on choisit avec la souris ou les flèches + Entrée, et le nom,
 * la forme et le dosage se remplissent. Le texte libre reste possible (produit absent de la liste).
 */
import { useFormContext } from 'react-hook-form';
import { SuggestField } from '@/components/form/SuggestField';
import { type Medication, type MedicationCatalog, prescriptionLine, searchMedications } from './catalog';

export function MedicationField({
  name,
  dosageName,
  label,
  catalog,
  catalogState,
  onPick,
}: {
  /** Chemin du champ médicament dans le formulaire (« content.items.0.medication »). */
  name: string;
  /** Chemin du champ dosage, rempli au choix d'un médicament. */
  dosageName: string;
  label: string;
  catalog: MedicationCatalog | null;
  catalogState: 'loading' | 'ready' | 'error';
  onPick?: (m: Medication) => void;
}) {
  const { setValue } = useFormContext();
  return (
    <SuggestField<Medication>
      name={name}
      label={label}
      hint={catalogHint(catalogState)}
      required
      suggest={(value) => (catalog ? searchMedications(catalog, value) : [])}
      optionKey={medicationKey}
      renderOption={(m) => <MedicationOption m={m} />}
      onPick={(m) => {
        const line = prescriptionLine(m);
        setValue(name, line.medication, { shouldDirty: true, shouldValidate: true });
        setValue(dosageName, line.dosage, { shouldDirty: true });
        onPick?.(m);
      }}
      listLabel={(value) => `Médicaments correspondant à « ${value} »`}
    />
  );
}

export const medicationKey = (m: Medication) => `${m.name}|${m.strength}|${m.form}|${m.dci}`;

export function catalogHint(state: 'loading' | 'ready' | 'error') {
  return state === 'loading'
    ? 'Chargement de la liste des médicaments…'
    : state === 'error'
      ? 'Liste des médicaments indisponible : écrivez le nom en entier.'
      : 'Tapez le début du nom ou de la DCI (2 lettres au moins), puis choisissez dans la liste. Un produit absent peut être écrit en entier.';
}

export function MedicationOption({ m }: { m: Medication }) {
  return (
    <>
      <span className="font-medium">{m.name}</span>
      {m.strength && <span> {m.strength}</span>}
      <span className="text-ink-muted">, {m.form}</span>
      <span className="block text-xs text-ink-muted">
        {m.dci.toLowerCase()}
        {m.generic ? ' · générique' : ''}
      </span>
    </>
  );
}
