import type { PatientDto } from '@cura/shared';
import { Search, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { ageFrom, formatBirthDate, LIMITS } from '@cura/shared';
import { fullName, searchable, useDebounced, usePatientSearch } from './api';
import { CreatePatientForm } from './PatientForm';
import { useText } from '@/i18n';
import { patientText } from './text';
import { PhoneNumber } from '@/components/ui/phone';

/** Ligne d'identification d'un patient : de quoi distinguer deux homonymes d'un coup d'œil. */
export function PatientIdentity({ patient }: { patient: PatientDto }) {
  const t = useText(patientText);
  return (
    <div className="min-w-0">
      <p className="truncate font-medium">{fullName(patient)}</p>
      <p className="truncate text-xs text-ink-muted">
        {formatBirthDate(patient.birthDate)} ({t.years(ageFrom(patient.birthDate))}) · <PhoneNumber value={patient.phone} />
      </p>
    </div>
  );
}

/**
 * Trouver un patient par nom ou téléphone, ou créer son dossier sans quitter le parcours
 * (premier passage au cabinet). La saisie de recherche pré-remplit le nouveau dossier.
 */
export function PatientPicker({ onSelect }: { onSelect: (patient: PatientDto) => void }) {
  const t = useText(patientText);
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const debounced = useDebounced(search);
  const results = usePatientSearch(debounced);

  if (creating) {
    return <CreatePatientForm initialName={/\d/.test(search) ? '' : search} onCreated={onSelect} onCancel={() => setCreating(false)} />;
  }

  const patients = results.data?.data ?? [];
  return (
    <div className="space-y-3">
      <label className="relative block">
        <span className="sr-only">{t.search}</span>
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" aria-hidden />
        <Input
          autoFocus
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t.searchPlaceholder}
          maxLength={LIMITS.searchQuery.max}
          className="ps-9"
        />
      </label>

      {searchable(debounced) && results.isPending && <Spinner label={t.searching} className="py-4" />}
      {searchable(debounced) && results.isSuccess && (
        <ul aria-label={t.found} className="divide-y divide-border rounded-md border border-border">
          {patients.length === 0 && <li className="px-3 py-4 text-center text-ink-muted">{t.notFoundDot}</li>}
          {patients.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onSelect(p)}
                className="w-full cursor-pointer px-3 py-2 text-start hover:bg-surface-muted"
              >
                <PatientIdentity patient={p} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!searchable(search) && <p className="text-xs text-ink-muted">{t.minChars}</p>}

      <Button variant="secondary" onClick={() => setCreating(true)} className="w-full">
        <UserPlus className="size-4" aria-hidden />
        {t.newRecord}
      </Button>
    </div>
  );
}
