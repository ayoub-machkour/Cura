/**
 * Démarrage du build de PRODUCTION (dist/) dans un DOM simulé : le bundle s'exécute-t-il
 * et l'application s'affiche-t-elle ? Attrape les pages blanches dues à l'ordre de chargement
 * des fichiers, invisibles pour les tests unitaires (qui n'utilisent pas le build).
 *
 * L'API n'est pas joignable ici : on attend l'écran de connexion (session absente).
 */
import { readdirSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const assets = new URL('../dist/assets/', import.meta.url);
const entry = readdirSync(assets).find((f) => /^index-.*\.js$/.test(f));
if (!entry) throw new Error('dist/ introuvable : lancez d’abord vite build');

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost/connexion',
  pretendToBeVisual: true,
});
const errors = [];
for (const key of [
  'window',
  'document',
  'navigator',
  'location',
  'history',
  'localStorage',
  'HTMLElement',
  'Element',
  'Node',
  'MutationObserver',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
]) {
  // localStorage : Node 25+ en a un propre (avertissement sans --localstorage-file), on prend celui du DOM simulé.
  if (!(key in globalThis) || ['window', 'document', 'location', 'history', 'navigator', 'localStorage'].includes(key)) {
    Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
  }
}
// L'API est hors ligne : toute requête répond « pas de session ».
globalThis.fetch = async () => new Response(JSON.stringify({ code: 'UNAUTHENTICATED', message: '' }), { status: 401 });
process.on('uncaughtException', (e) => errors.push(e));
dom.window.addEventListener('error', (e) => errors.push(e.error ?? e.message));
const consoleError = console.error;
console.error = (...args) => errors.push(args.join(' '));

try {
  await import(new URL(entry, assets).href);
} catch (err) {
  errors.push(err);
}
for (let i = 0; i < 50 && !dom.window.document.querySelector('h1'); i++) await new Promise((r) => setTimeout(r, 100));

console.error = consoleError;
const title = dom.window.document.querySelector('h1')?.textContent;
if (errors.length > 0 || title !== 'Bon retour au cabinet') {
  console.error('Le build de production ne démarre pas correctement.');
  for (const e of errors) console.error(' -', e instanceof Error ? e.stack : e);
  console.error(' - titre affiché :', title ?? '(page blanche)');
  process.exit(1);
}
console.log(`smoke-dist : le build démarre et affiche « ${title} ».`);
process.exit(0);
