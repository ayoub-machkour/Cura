/**
 * Règle de rédaction du projet : jamais de tiret cadratin (U+2014) dans l'application,
 * ni dans le texte affiché, ni dans les notifications, ni dans le code.
 * Lancé en CI : le fichier et la ligne fautifs sont indiqués.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname.replace(
  /^\/([A-Za-z]:)/,
  "$1",
);
// Tout le dépôt : code, configuration, documentation (README), scripts.
const SCAN = ["."];
const SKIP = new Set([
  ".git",
  "node_modules",
  "dist",
  ".expo",
  ".turbo",
  "coverage",
  ".results",
  ".report",
  ".auth",
  "pnpm-lock.yaml",
]);
const FORBIDDEN = "\u2014";

const offences = [];
function check(path) {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat) return;
  if (stat.isDirectory()) {
    for (const name of readdirSync(path))
      if (!SKIP.has(name)) check(join(path, name));
    return;
  }
  if (
    !/(\.(ts|tsx|js|mjs|json|html|css|sql|conf|template|ya?ml|md|sh|example)|Dockerfile|\.gitignore)$/.test(
      path,
    )
  )
    return;
  readFileSync(path, "utf8")
    .split("\n")
    .forEach((line, i) => {
      if (line.includes(FORBIDDEN))
        offences.push(
          `${relative(ROOT, path)}:${i + 1}: ${line.trim().slice(0, 120)}`,
        );
    });
}
for (const p of SCAN) check(join(ROOT, p));

if (offences.length > 0) {
  console.error(
    `Tiret cadratin interdit (${offences.length}) : utilisez « · », « : », une virgule ou une nouvelle phrase.`,
  );
  for (const o of offences) console.error(`  ${o}`);
  process.exit(1);
}
console.log("check-typography : aucun tiret cadratin.");
