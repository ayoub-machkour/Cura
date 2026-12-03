/**
 * Nouvelle version déployée pendant qu'un onglet était ouvert : l'ancienne page demande des fichiers
 * (noms à empreinte) qui n'existent plus. On recharge UNE fois pour prendre la nouvelle version ;
 * si le problème persiste, la page d'erreur s'affiche au lieu de recharger en boucle.
 */
const KEY = 'cura.reloadedForNewVersion';
const WINDOW_MS = 30_000;

export function isStaleChunkError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(
    message,
  );
}

/** Recharge si ce n'est pas déjà fait il y a moins de 30 s. Renvoie true si un rechargement est lancé. */
export function reloadOnceForNewVersion(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeSession(),
  reload = () => window.location.reload(),
): boolean {
  const last = Number(storage?.getItem(KEY) ?? 0);
  if (Date.now() - last < WINDOW_MS) return false;
  storage?.setItem(KEY, String(Date.now()));
  reload();
  return true;
}

function safeSession(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Branché au démarrage : Vite signale l'échec de préchargement d'un fichier. */
export function installNewVersionRecovery(): void {
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadOnceForNewVersion()) event.preventDefault();
  });
}
