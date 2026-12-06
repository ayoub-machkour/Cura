/**
 * Service worker (public/sw.js) : garde sur le poste la page et les fichiers de l'application, pour
 * qu'elle s'ouvre même sans internet et affiche le programme du jour enregistré. Production seulement
 * (en développement, Vite sert des fichiers qui changent à chaque modification).
 */
export function registerOfflineShell(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Navigateur sans service worker (navigation privée…) : l'application marche, sans le secours hors ligne.
    });
  });
}
