/**
 * Voir l'installation comme en production : une pile VIDE et isolée (docker-compose.e2e.yml,
 * port 8081), jamais la base de dev. Affiche l'adresse et le code d'installation.
 *
 *   pnpm try:install           → pile vide démarrée, adresse et code affichés
 *   pnpm try:install --stop    → arrête la pile et efface ses données
 *
 * Utilise les images cura-api:dev et cura-web:dev déjà construites (voir README).
 */
import { spawnSync } from "node:child_process";

const COMPOSE = ["compose", "-f", "docker-compose.e2e.yml"];
const URL = "http://localhost:8081/installation";
const shell = process.platform === "win32";
const docker = (args, opts = {}) =>
  spawnSync("docker", [...COMPOSE, ...args], {
    stdio: "inherit",
    shell,
    ...opts,
  });

docker(["down", "--volumes", "--remove-orphans"]);
if (process.argv.includes("--stop")) {
  console.log("\nPile d'essai arrêtée, ses données effacées.");
  process.exit(0);
}
if (docker(["up", "-d", "--wait", "nginx"]).status !== 0) process.exit(1);

const logs = spawnSync("docker", [...COMPOSE, "logs", "api"], {
  encoding: "utf8",
  shell,
});
const code = /saisissez le code ([A-Z0-9-]+)/.exec(
  `${logs.stdout}${logs.stderr}`,
)?.[1];
console.log(`
Cabinet vide prêt (aucune donnée, base séparée de celle de dev).
  Ouvrez       : ${URL}
  Code         : ${code ?? "introuvable : docker compose -f docker-compose.e2e.yml logs api"}
  Pour arrêter : pnpm try:install --stop
`);
