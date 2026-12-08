/**
 * Tests de bout en bout sur une pile ISOLÉE (docker-compose.e2e.yml), jamais sur la base de dev.
 *
 *   pnpm e2e                 → images reconstruites, pile vide, installation + démo, Playwright, arrêt
 *   pnpm e2e --keep          → laisse la pile démarrée après les tests (pour inspecter : :18081)
 *   pnpm e2e --no-build      → réutilise les images cura-api:dev et cura-web:dev existantes
 *   pnpm e2e -- <args>       → arguments transmis à Playwright (ex. un seul fichier)
 *
 * Les images sont construites avec « docker build » (le constructeur « bake » de Compose v5
 * échoue sous Windows sur le chemin du Dockerfile).
 */
import { spawnSync } from "node:child_process";

const COMPOSE = ["compose", "-f", "docker-compose.e2e.yml"];
const BASE_URL = "http://localhost:18081";

const args = process.argv.slice(2);
const keep = args.includes("--keep");
const build = !args.includes("--no-build");
const separator = args.indexOf("--");
const playwrightArgs = separator === -1 ? [] : args.slice(separator + 1);

function run(command, commandArgs, env = {}) {
  console.log(`\n> ${command} ${commandArgs.join(" ")}`);
  const result = spawnSync(command, commandArgs, {
    stdio: "inherit",
    env: { ...process.env, ...env },
    shell: process.platform === "win32",
  });
  return result.status ?? 1;
}
function must(command, commandArgs, env) {
  const status = run(command, commandArgs, env);
  if (status !== 0) {
    stop();
    process.exit(status);
  }
}
function stop() {
  if (!keep)
    run("docker", [...COMPOSE, "down", "--volumes", "--remove-orphans"]);
}

if (build) {
  must("docker", [
    "build",
    "-q",
    "-f",
    "apps/api/Dockerfile",
    "-t",
    "cura-api:dev",
    ".",
  ]);
  must("docker", [
    "build",
    "-q",
    "-f",
    "apps/web/Dockerfile",
    "-t",
    "cura-web:dev",
    ".",
  ]);
}
// Toujours une base vide : on repart de zéro même si une pile précédente est restée démarrée.
run("docker", [...COMPOSE, "down", "--volumes", "--remove-orphans"]);
must("docker", [...COMPOSE, "up", "-d", "--wait", "nginx"]);
// Une autre application sur le même port (ex. un ancien serveur) répondrait à la place de Cura.
const setupStatus = await fetch(`${BASE_URL}/api/v1/setup/status`)
  .then((r) => r.json())
  .catch(() => null);
if (typeof setupStatus?.installed !== "boolean") {
  console.error(
    `${BASE_URL} ne répond pas comme Cura : une autre application utilise sans doute ce port. Fermez-la, puis relancez.`,
  );
  stop();
  process.exit(1);
}
// Pas de compte administrateur : comme en production, le cabinet est installé avec le code
// affiché dans les journaux de l'API, par le médecin titulaire (fait par seed:demo).
const logs = spawnSync("docker", [...COMPOSE, "logs", "api"], {
  encoding: "utf8",
  shell: process.platform === "win32",
});
const setupCode = /saisissez le code ([A-Z0-9-]+)/.exec(
  `${logs.stdout}${logs.stderr}`,
)?.[1];
if (!setupCode) {
  console.error("Code d'installation introuvable dans les journaux de l'API.");
  stop();
  process.exit(1);
}
must("pnpm", ["--filter", "@cura/api", "seed:demo"], {
  SEED_API_URL: `${BASE_URL}/api/v1`,
  SEED_SETUP_CODE: setupCode,
  SEED_MAILPIT_URL: "http://localhost:18025",
});
const status = run(
  "pnpm",
  ["--filter", "@cura/web", "exec", "playwright", "test", ...playwrightArgs],
  { E2E_BASE_URL: BASE_URL },
);
stop();
process.exit(status);
