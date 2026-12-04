/*
 * Thème appliqué AVANT l'affichage de l'application (pas d'éclair blanc en mode sombre).
 * Choix mémorisé sur le poste (« cura.theme » : light, dark ou system) ; system par défaut.
 * Fichier servi par le site lui-même : autorisé par la politique de sécurité (script-src 'self').
 */
(function () {
  var pref = 'system';
  try {
    pref = localStorage.getItem('cura.theme') || 'system';
  } catch (e) {}
  var dark = pref === 'dark' || (pref !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
})();
