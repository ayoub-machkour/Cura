/**
 * Démarre Cura sur ce poste, en une commande (Docker Desktop doit être lancé) :
 *
 *   pnpm start              → base, Redis, migrations, API et application cabinet (http://localhost:8080)
 *   pnpm start --telephone  → pareil, et joignable depuis un téléphone du même Wi-Fi (application mobile)
 *   pnpm stop               → arrête tout (les données sont gardées)
 *
 * Premier lancement : crée le fichier .env (mots de passe et secrets tirés au hasard) s'il n'existe
 * pas, puis affiche l'adresse de la page d'installation et son code.
 * Les images sont construites avec « docker build » : le constructeur « bake » de Compose v5
 * échoue sous Windows sur le chemin du Dockerfile (« docker compose up --build »).
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";

// docker est un exécutable : pas besoin de passer par un shell (et pas d'avertissement de Node).
const shell = false;
const APP_URL = "http://localhost:8080";
const args = process.argv.slice(2);

function must(command, commandArgs, env = {}) {
  console.log(`\n> ${command} ${commandArgs.join(" ")}`);
  const { status } = spawnSync(command, commandArgs, {
    stdio: "inherit",
    shell,
    env: { ...process.env, ...env },
  });
  if (status !== 0) {
    console.error(
      command === "docker"
        ? "\nÉchec. Docker Desktop est-il démarré ? (icône de la baleine dans la barre des tâches)"
        : "\nÉchec.",
    );
    process.exit(status ?? 1);
  }
}

if (args.includes("--stop")) {
  must("docker", ["compose", "stop"]);
  console.log(
    "\nCura est arrêté. Les données sont gardées. Relancer : pnpm start",
  );
  process.exit(0);
}

// Premier lancement : .env créé depuis le modèle, avec des secrets propres à ce poste.
if (!existsSync(".env")) {
  const secret = (bytes) => randomBytes(bytes).toString("hex");
  const pg = secret(16);
  const redis = secret(16);
  const env = readFileSync(".env.example", "utf8")
    .replace("change-me-with-at-least-32-random-characters", secret(32))
    .replace("change-me-with-another-32-random-characters-min", secret(32))
    .replace(/^(POSTGRES_PASSWORD=)change-me$/m, `$1${pg}`)
    .replace("postgres://cura:change-me@", `postgres://cura:${pg}@`)
    .replace(/^(REDIS_PASSWORD=)change-me$/m, `$1${redis}`)
    .replace("redis://:change-me@", `redis://:${redis}@`);
  // Les commentaires du modèle parlent de « change-me » : seules les valeurs comptent.
  if (/^[^#\n]*change-me/m.test(env))
    throw new Error(
      "Une valeur « change-me » de .env.example n'est pas remplacée.",
    );
  writeFileSync(".env", env);
  console.log(
    "Fichier .env créé (mots de passe et secrets tirés au hasard, propres à ce poste).",
  );
}

const phone = args.includes("--telephone");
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
// Téléphone : Nginx écoute sur le réseau local (sinon ce PC seulement).
must(
  "docker",
  ["compose", "up", "-d", "--wait"],
  phone ? { HTTP_BIND: "0.0.0.0" } : {},
);

// Cabinet pas encore installé : l'API écrit un nouveau code d'installation dans son journal à
// chaque démarrage ; le dernier est le bon.
const status = await fetch(`${APP_URL}/api/v1/setup/status`)
  .then((r) => r.json())
  .catch(() => null);
console.log(`\nCura est démarré : ${APP_URL}`);
if (status && !status.installed) {
  const logs = spawnSync("docker", ["compose", "logs", "api"], {
    encoding: "utf8",
    shell,
  });
  const code = [
    ...`${logs.stdout}${logs.stderr}`.matchAll(
      /saisissez le code ([A-Z0-9-]+)/g,
    ),
  ].at(-1)?.[1];
  console.log(
    `Première utilisation : ouvrez ${APP_URL}/installation et saisissez le code ${code ?? "(voir : docker compose logs api)"}`,
  );
}
console.log(
  "Emails envoyés par l'application (codes de connexion, rappels) : http://localhost:8025",
);
if (phone) {
  const lan = Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal)
    .map((i) => `http://${i.address}:8080`);
  console.log(
    `Depuis un téléphone du même Wi-Fi : ${lan.join(" ou ") || "adresse IP de ce PC, port 8080"}`,
  );
  console.log(
    "Puis, dans un autre terminal : pnpm mobile (un QR code s'affiche, à scanner avec le téléphone)",
  );
}
