#!/bin/sh
# =============================================================================
# Restauration d'une sauvegarde Cura (sur le serveur, depuis la racine du projet).
#
#   backup/restore.sh <clé-privée-age> <cura-…-db.dump.age> <cura-…-documents.tar.age>
#
# REMPLACE la base et les documents actuels par ceux de la sauvegarde. L'API est arrêtée pendant
# l'opération puis relancée. Faire d'abord une sauvegarde de l'état actuel si besoin :
#   docker compose -f docker-compose.prod.yml run --rm backup once
#
# Variables : COMPOSE_PROJECT (défaut cura-prod), COMPOSE_FILE (défaut docker-compose.prod.yml),
# DOCUMENTS_VOLUME (défaut <projet>_documents_prod), POSTGRES_USER / POSTGRES_DB (lus dans .env.production).
# =============================================================================
set -eu

[ $# -eq 3 ] || { echo "usage : $0 <clé-privée-age> <db.dump.age> <documents.tar.age>" >&2; exit 2; }
# Chemin absolu compris par Docker : « pwd -W » donne C:/… sous Windows (Git Bash), sinon « pwd ».
abs() { echo "$(cd "$(dirname "$1")" && { pwd -W 2>/dev/null || pwd; })/$(basename "$1")"; }
KEY="$(abs "$1")"
DB="$(abs "$2")"
DOCS="$(abs "$3")"
for f in "$KEY" "$DB" "$DOCS"; do [ -f "$f" ] || { echo "Fichier introuvable : $f" >&2; exit 2; }; done

PROJECT="${COMPOSE_PROJECT:-cura-prod}"
FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
ENV_FILE="${ENV_FILE:-.env.production}"
if [ -f "$ENV_FILE" ]; then set -a; . "./$ENV_FILE"; set +a; fi
: "${POSTGRES_USER:?POSTGRES_USER requis}" "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD requis}"
POSTGRES_DB="${POSTGRES_DB:-cura_prod}"
IMAGE="${BACKUP_IMAGE:-cura-backup:${API_VERSION:-latest}}"

printf 'Restaurer « %s » et les documents dans le projet %s ? Les données actuelles seront REMPLACÉES. [oui/non] ' "$POSTGRES_DB" "$PROJECT"
read -r answer
[ "$answer" = "oui" ] || { echo "Abandon."; exit 1; }

echo "Arrêt de l'API…"
docker compose -p "$PROJECT" -f "$FILE" stop api

echo "Base de données…"
docker run --rm -i --network "${PROJECT}_default" \
  -e PGHOST=postgres -e PGUSER="$POSTGRES_USER" -e PGPASSWORD="$POSTGRES_PASSWORD" -e PGDATABASE="$POSTGRES_DB" \
  -v "$KEY:/key:ro" -v "$DB:/in.age:ro" --entrypoint sh "$IMAGE" \
  -c 'set -o pipefail; age -d -i /key /in.age | pg_restore --clean --if-exists --no-owner --exit-on-error -d "$PGDATABASE"'

echo "Documents…"
docker run --rm -i -v "${DOCUMENTS_VOLUME:-${PROJECT}_documents_prod}:/documents" -v "$KEY:/key:ro" -v "$DOCS:/in.age:ro" --entrypoint sh "$IMAGE" \
  -c 'set -o pipefail; find /documents -mindepth 1 -delete && age -d -i /key /in.age | tar -C /documents -xpf -'

echo "Relance de l'API…"
docker compose -p "$PROJECT" -f "$FILE" up -d api
echo "Restauration terminée."
