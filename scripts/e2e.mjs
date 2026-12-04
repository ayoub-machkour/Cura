/**
 * Tests de bout en bout sur une pile ISOLÉE (docker-compose.e2e.yml), jamais sur la base de dev.
 *
 *   pnpm e2e                 → images reconstruites, pile vide, admin + démo, Playwright, arrêt
 *   pnpm e2e --keep          → laisse la pile démarrée après les tests (pour inspecter : :8081)
 *   pnpm e2e --no-build      → réutilise les images cura-api:dev et cura-web:dev existantes
 *   pnpm e2e -- <args>       → arguments transmis à Playwright (ex. un seul fichier)
 *
 * Les images sont construites avec « docker build » (le constructeur « bake » de Compose v5
 * échoue sous Windows sur le chemin du Dockerfile).
 */
import { spawnSync } from "node:child_process";

const COMPOSE = ["compose", "-f", "docker-compose.e2e.yml"];
const BASE_URL = "http://localhost:8081";
// Comptes de la pile de test uniquement (valeurs factices, base effacée à chaque lancement).
const ADMIN_EMAIL = "admin@e2e.cura.local";
const ADMIN_PASSWORD = "e2e-admin-password-not-real";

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
must("docker", [
  ...COMPOSE,
  "exec",
  "-T",
  "-e",
  `ADMIN_EMAIL=${ADMIN_EMAIL}`,
  "-e",
  `ADMIN_PASSWORD=${ADMIN_PASSWORD}`,
  "api",
  "node",
  "dist/create-admin.js",
]);
must("pnpm", ["--filter", "@cura/api", "seed:demo"], {
  SEED_API_URL: `${BASE_URL}/api/v1`,
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
});
const status = run(
  "pnpm",
  ["--filter", "@cura/web", "exec", "playwright", "test", ...playwrightArgs],
  { E2E_BASE_URL: BASE_URL },
);
stop();
process.exit(status);
