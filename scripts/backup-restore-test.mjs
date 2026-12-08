/**
 * Une sauvegarde n'existe que si on sait la RESTAURER. Ce test fait le tour complet sur la pile
 * de test isolée (docker-compose.e2e.yml), jamais sur la base de développement ni de production :
 *
 *   1. empreinte de la base (patients, RDV, comptes) + un fichier témoin dans les documents ;
 *   2. sauvegarde « cura-backup once » avec une clé age JETABLE (créée pour ce test) ;
 *   3. vérifie que les fichiers sont chiffrés (aucun nom de patient lisible) ;
 *   4. modifie les données (patient ajouté, fichier témoin supprimé) ;
 *   5. restaure avec le VRAI script backup/restore.sh ;
 *   6. vérifie : même empreinte, ajout disparu, fichier témoin revenu, API de nouveau en service.
 *
 * Prérequis : pile de test démarrée avec des données (« pnpm e2e --keep »).
 *   pnpm backup:test
 */
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PROJECT = "cura-e2e";
const COMPOSE = ["compose", "-p", PROJECT, "-f", "docker-compose.e2e.yml"];
const DB = {
  user: "cura_e2e",
  password: "cura_e2e_password",
  name: "cura_e2e",
};
const VOLUME = `${PROJECT}_documents`;
const IMAGE = "cura-backup:dev";
const BASE_URL = "http://localhost:18081";

function sh(command, args, { input, env } = {}) {
  const r = spawnSync(command, args, {
    input,
    encoding: "utf8",
    env: { ...process.env, ...env },
    shell: false,
  });
  if (r.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} a échoué (${r.status})\n${r.stdout}\n${r.stderr}`,
    );
  }
  return r.stdout.trim();
}
const docker = (args, opts) => sh("docker", args, opts);
const psql = (sql) =>
  docker([
    ...COMPOSE,
    "exec",
    "-T",
    "postgres",
    "psql",
    "-U",
    DB.user,
    "-d",
    DB.name,
    "-Atc",
    sql,
  ]);
const inVolume = (script) =>
  docker([
    "run",
    "--rm",
    "-v",
    `${VOLUME}:/d`,
    "--entrypoint",
    "sh",
    IMAGE,
    "-c",
    script,
  ]);
/** Chemin utilisable par Docker Desktop sous Windows comme sous Linux. */
const hostPath = (p) => p.replace(/\\/g, "/");
function check(condition, message) {
  if (!condition) throw new Error(`ÉCHEC : ${message}`);
  console.log(`  ✓ ${message}`);
}

const FINGERPRINT = `SELECT (SELECT count(*) FROM patients) || '|' || (SELECT count(*) FROM appointments) || '|' ||
  (SELECT count(*) FROM users) || '|' ||
  (SELECT md5(coalesce(string_agg(id::text || first_name || last_name, ',' ORDER BY id), '')) FROM patients)`;

const work = mkdtempSync(join(tmpdir(), "cura-backup-test-"));
try {
  console.log("> Préparation");
  docker(["build", "-q", "-t", IMAGE, "backup"]);
  const before = psql(FINGERPRINT);
  const patients = Number(before.split("|")[0]);
  check(patients > 0, `pile de test avec des données (${patients} patients)`);
  const sampleName = psql(
    "SELECT last_name FROM patients ORDER BY last_name LIMIT 1",
  );
  inVolume(
    "mkdir -p /d/restore-test && printf 'ordonnance-temoin' > /d/restore-test/temoin.pdf",
  );

  // Clé jetable : la clé privée ne quitte pas ce dossier temporaire, effacé à la fin.
  const keyFile = join(work, "cle.txt");
  writeFileSync(
    keyFile,
    docker(["run", "--rm", "--entrypoint", "age-keygen", IMAGE]) + "\n",
  );
  const recipient = readFileSync(keyFile, "utf8").match(
    /public key: (age1\w+)/,
  )?.[1];
  check(Boolean(recipient), "clé age jetable créée");

  console.log("> Sauvegarde");
  const backups = join(work, "sauvegardes");
  docker([
    "run",
    "--rm",
    "--network",
    `${PROJECT}_default`,
    "-e",
    "PGHOST=postgres",
    "-e",
    `PGUSER=${DB.user}`,
    "-e",
    `PGPASSWORD=${DB.password}`,
    "-e",
    `PGDATABASE=${DB.name}`,
    "-e",
    `BACKUP_AGE_RECIPIENT=${recipient}`,
    "-v",
    `${VOLUME}:/documents:ro`,
    "-v",
    `${hostPath(backups)}:/backups`,
    IMAGE,
    "once",
  ]);
  const files = readdirSync(backups);
  const dbFile = files.find((f) => f.endsWith("-db.dump.age"));
  const docsFile = files.find((f) => f.endsWith("-documents.tar.age"));
  check(Boolean(dbFile && docsFile), "base et documents sauvegardés");
  check(
    files.includes("last-success"),
    "« last-success » écrit (contrôle de santé)",
  );
  check(
    !files.some((f) => f.endsWith(".partial")),
    "aucun fichier partiel laissé",
  );
  for (const f of [dbFile, docsFile]) {
    const bytes = readFileSync(join(backups, f));
    check(
      bytes.subarray(0, 21).toString() === "age-encryption.org/v1",
      `${f} : chiffré (en-tête age)`,
    );
    check(
      !bytes.includes(Buffer.from(sampleName)) &&
        !bytes.includes(Buffer.from("ordonnance-temoin")),
      `${f} : aucune donnée lisible`,
    );
  }

  console.log("> Modification des données après la sauvegarde");
  // Téléphone propre à ce passage : un passage précédent interrompu ne fausse pas la vérification.
  const marker = `+2126${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
  psql(
    `INSERT INTO patients (first_name, last_name, birth_date, phone) VALUES ('Ajout', 'Apres', '1990-01-01', '${marker}')`,
  );
  inVolume("rm -rf /d/restore-test");
  check(psql(FINGERPRINT) !== before, "les données ont bien changé");

  console.log("> Restauration avec backup/restore.sh");
  const out = sh(
    "sh",
    [
      "backup/restore.sh",
      hostPath(keyFile),
      hostPath(join(backups, dbFile)),
      hostPath(join(backups, docsFile)),
    ],
    {
      input: "oui\n",
      env: {
        MSYS_NO_PATHCONV: "1",
        COMPOSE_PROJECT: PROJECT,
        COMPOSE_FILE: "docker-compose.e2e.yml",
        ENV_FILE: join(work, "absent.env"),
        POSTGRES_USER: DB.user,
        POSTGRES_PASSWORD: DB.password,
        POSTGRES_DB: DB.name,
        DOCUMENTS_VOLUME: VOLUME,
        BACKUP_IMAGE: IMAGE,
      },
    },
  );
  check(
    out.includes("Restauration terminée"),
    "script de restauration terminé",
  );

  console.log("> Vérifications");
  check(
    psql(FINGERPRINT) === before,
    "base identique à la sauvegarde (patients, RDV, comptes)",
  );
  check(
    psql(`SELECT count(*) FROM patients WHERE phone = '${marker}'`) === "0",
    "l'ajout postérieur a disparu",
  );
  check(
    inVolume("cat /d/restore-test/temoin.pdf") === "ordonnance-temoin",
    "fichier témoin restauré à l'identique",
  );
  docker([...COMPOSE, "up", "-d", "--wait", "api"]);
  // Nginx a marqué l'API indisponible pendant l'arrêt : il la réessaie seul après quelques secondes.
  let status = 0;
  for (let i = 0; i < 30 && status !== 200; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 1000));
    status = (
      await fetch(`${BASE_URL}/api/v1/public/doctors`).catch(() => ({
        status: 0,
      }))
    ).status;
  }
  check(
    status === 200,
    "API de nouveau en service après la restauration (via Nginx)",
  );
  console.log("\nOK : sauvegarde chiffrée, restaurée et vérifiée.");
} finally {
  try {
    inVolume("rm -rf /d/restore-test");
  } catch {
    // Pile déjà arrêtée : rien à nettoyer dans le volume.
  }
  // Fichiers écrits par le conteneur (propriétaire root sous Linux) : effacés par un conteneur.
  try {
    docker([
      "run",
      "--rm",
      "-v",
      `${hostPath(work)}:/w`,
      "--entrypoint",
      "sh",
      IMAGE,
      "-c",
      "rm -rf /w/*",
    ]);
  } catch {
    // Rien à effacer.
  }
  rmSync(work, { recursive: true, force: true });
}
