/**
 * Vérification du build : aucun cycle d'imports entre les fichiers JavaScript générés.
 *
 * Un cycle (A importe B qui importe A) fait exécuter un fichier avant qu'un autre soit prêt :
 * en production, cela donne une page blanche (« Cannot read properties of undefined »),
 * invisible pour les tests unitaires. Lancé automatiquement par `pnpm build`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = new URL('../dist/assets/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
// Imports statiques uniquement (« from"./x.js" » ou « import"./x.js" ») : les import() dynamiques ne bloquent pas l'exécution.
const graph = new Map(
  files.map((f) => {
    const code = readFileSync(join(dir, f), 'utf8');
    const deps = [...code.matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)].map((m) => m[1]);
    return [f, [...new Set(deps)]];
  }),
);

const state = new Map(); // 1 = en cours, 2 = terminé
function visit(file, path) {
  if (state.get(file) === 2) return;
  if (state.get(file) === 1) {
    const cycle = [...path.slice(path.indexOf(file)), file].join(' → ');
    console.error(`Cycle d'imports entre fichiers générés : ${cycle}`);
    process.exit(1);
  }
  state.set(file, 1);
  for (const dep of graph.get(file) ?? []) visit(dep, [...path, file]);
  state.set(file, 2);
}
for (const file of graph.keys()) visit(file, []);
console.log(`check-chunks : ${files.length} fichiers, aucun cycle d'imports.`);
