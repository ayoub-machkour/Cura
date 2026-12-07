/**
 * Champ « Médicament » de l'ordonnance avec la liste des médicaments du Maroc : on tape le début
 * du nom commercial ou de la DCI, on choisit avec la souris ou les flèches + Entrée, et le nom,
 * la forme et le dosage se remplissent. Le texte libre reste possible (produit absent de la liste).
 */
import { useId, useState, type KeyboardEvent } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import { TextField } from '@/components/form/form';
import { cn } from '@/lib/cn';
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
  const { control, setValue } = useFormContext();
  const value = (useWatch({ control, name }) as string | undefined) ?? '';
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const results = open && catalog ? searchMedications(catalog, value) : [];
  const expanded = results.length > 0;

  const pick = (m: Medication) => {
    const line = prescriptionLine(m);
    setValue(name, line.medication, { shouldDirty: true, shouldValidate: true });
    setValue(dosageName, line.dosage, { shouldDirty: true });
    onPick?.(m);
    setOpen(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      setActive((i) => (results.length ? (i + 1) % results.length : 0));
    } else if (e.key === 'ArrowUp' && expanded) {
      e.preventDefault();
      setActive((i) => (i - 1 + results.length) % results.length);
    } else if (e.key === 'Enter' && expanded) {
      e.preventDefault();
      pick(results[active] ?? results[0]!);
    } else if (e.key === 'Escape' && expanded) {
      e.preventDefault();
      setOpen(false);
    }
  };

  const hint =
    catalogState === 'loading'
      ? 'Chargement de la liste des médicaments…'
      : catalogState === 'error'
        ? 'Liste des médicaments indisponible : écrivez le nom en entier.'
        : 'Tapez le début du nom ou de la DCI (2 lettres au moins), puis choisissez dans la liste. Un produit absent peut être écrit en entier.';

  return (
    <div
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <TextField
        name={name}
        label={label}
        hint={hint}
        required
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded ? `${listId}-${active}` : undefined}
        onInput={() => {
          setOpen(true);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label={`Médicaments correspondant à « ${value} »`}
        hidden={!expanded}
        className="absolute inset-x-0 top-[4.25rem] z-20 max-h-80 overflow-y-auto rounded-md border border-border bg-surface py-1 shadow-lg"
      >
        {results.map((m, i) => (
          <li
            key={`${m.name}|${m.strength}|${m.form}|${m.dci}`}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === active}
            tabIndex={-1}
            // mousedown : choisir avant que le champ ne perde le focus.
            onMouseDown={(e) => {
              e.preventDefault();
              pick(m);
            }}
            onMouseEnter={() => setActive(i)}
            className={cn('cursor-pointer px-3 py-2 text-sm', i === active && 'bg-primary-soft')}
          >
            <span className="font-medium">{m.name}</span>
            {m.strength && <span> {m.strength}</span>}
            <span className="text-ink-muted">, {m.form}</span>
            <span className="block text-xs text-ink-muted">
              {m.dci.toLowerCase()}
              {m.generic ? ' · générique' : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
