import { Alert } from '@/components/ui/alert';
import type { AllergyAlert } from './allergy';

/** En tête de l'ordonnance : les allergies connues du patient, ou qu'il n'y en a pas de notée. */
export function KnownAllergies({ allergies, state }: { allergies: readonly string[]; state: 'loading' | 'ready' | 'error' }) {
  if (state === 'loading') return <p className="text-sm text-ink-muted">Vérification des allergies notées au dossier…</p>;
  if (state === 'error')
    return (
      <Alert tone="warning" title="Allergies non vérifiées">
        Le dossier de santé n’a pas pu être lu : vérifiez les allergies avec le patient.
      </Alert>
    );
  if (allergies.length === 0) return <p className="text-sm text-ink-muted">Aucune allergie notée dans le dossier de santé du patient.</p>;
  return (
    <Alert
      tone="warning"
      title={`Allergie${allergies.length > 1 ? 's' : ''} connue${allergies.length > 1 ? 's' : ''} : ${allergies.join(', ')}`}
    >
      Un message s’affiche sous un médicament de la même substance ou de la même famille. C’est une aide : vérifiez toujours.
    </Alert>
  );
}

/** Sous une ligne : le médicament correspond à une allergie notée. Ne bloque pas l'enregistrement. */
export function LineAllergyAlerts({ alerts }: { alerts: readonly AllergyAlert[] }) {
  if (alerts.length === 0) return null;
  return (
    <Alert tone="danger" title="Attention : allergie connue">
      <ul className="space-y-0.5">
        {alerts.map((a) => (
          <li key={a.allergy}>
            Allergie notée « {a.allergy} » : {a.reason}.
          </li>
        ))}
      </ul>
    </Alert>
  );
}
