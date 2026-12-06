/**
 * Avancement des premiers pas, mémorisé sur ce poste (le serveur n'a rien à en savoir) :
 *  - « sans secrétaire » : le médecin fait l'accueil lui-même, l'étape est faite ;
 *  - « jours fériés vérifiés » : rien à enregistrer côté serveur (fermés d'office) ;
 *  - « terminé » : les 5 étapes sont faites, l'entrée disparaît du menu.
 * Un événement prévient le menu dès que l'état change (même onglet), « storage » les autres onglets.
 */
import { useSyncExternalStore } from 'react';

const EVENT = 'cura:getting-started';
export type ProgressFlag = 'noSecretary' | 'closuresChecked' | 'done';
const key = (flag: ProgressFlag, doctorId: string) => `cura.gettingStarted.${flag}.${doctorId}`;

export function readFlag(flag: ProgressFlag, doctorId: string | null | undefined): boolean {
  if (!doctorId) return false;
  try {
    return localStorage.getItem(key(flag, doctorId)) === '1';
  } catch {
    return false;
  }
}

export function setFlag(flag: ProgressFlag, doctorId: string, on: boolean): void {
  try {
    if (on) localStorage.setItem(key(flag, doctorId), '1');
    else localStorage.removeItem(key(flag, doctorId));
  } catch {
    // Stockage indisponible (navigation privée) : l'état n'est simplement pas mémorisé.
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** Valeur à jour d'un indicateur (le composant se redessine quand il change). */
export function useFlag(flag: ProgressFlag, doctorId: string | null | undefined): boolean {
  return useSyncExternalStore(subscribe, () => readFlag(flag, doctorId));
}
