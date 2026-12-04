#!/bin/sh
# =============================================================================
# Sauvegarde Cura : base PostgreSQL + documents des patients, CHIFFRÉES.
#
#   cura-backup daemon   chaque jour à BACKUP_TIME (fuseau TZ), puis rétention
#   cura-backup once     une sauvegarde tout de suite (test, avant une mise à jour)
#
# Chiffrement « age » vers une CLÉ PUBLIQUE (BACKUP_AGE_RECIPIENT) : le serveur ne peut pas
# relire ses propres sauvegardes ; la clé privée est gardée hors du serveur (coffre, clé USB).
# Tout passe en flux (pg_dump | age, tar | age) : aucune copie en clair n'est écrite sur disque.
#
# Fichiers produits dans /backups :
#   cura-<date>-db.dump.age          base (format custom de pg_dump, pour pg_restore)
#   cura-<date>-documents.tar.age    fichiers déposés (ordonnances, analyses…)
#   last-success                     date de la dernière sauvegarde complète (contrôle de santé)
# =============================================================================
set -eu
set -o pipefail

: "${PGHOST:?PGHOST requis}" "${PGUSER:?PGUSER requis}" "${PGPASSWORD:?PGPASSWORD requis}" "${PGDATABASE:?PGDATABASE requis}"
: "${BACKUP_AGE_RECIPIENT:?BACKUP_AGE_RECIPIENT requis (clé publique age, « age1… »)}"
BACKUP_DIR="${BACKUP_DIR:-/backups}"
DOCUMENTS_DIR="${DOCUMENTS_DIR:-/documents}"
BACKUP_TIME="${BACKUP_TIME:-02:30}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"

log() { printf '%s cura-backup %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

case "$BACKUP_AGE_RECIPIENT" in
  age1*) ;;
  *) log "BACKUP_AGE_RECIPIENT doit être une clé publique age (age1…)"; exit 2 ;;
esac
case "$BACKUP_RETENTION_DAYS" in
  ''|*[!0-9]*) log "BACKUP_RETENTION_DAYS doit être un nombre de jours"; exit 2 ;;
esac

encrypt() { age -r "$BACKUP_AGE_RECIPIENT" -o "$1"; }

# Fichiers « .partial », renommés seulement quand la base ET les documents ont réussi : une
# sauvegarde interrompue ou en échec n'a jamais l'air complète, et ses restes sont effacés.
# Sous-shell ( … ) : « set -e » arrête la sauvegarde au premier échec sans arrêter le service.
backup_once() (
  set -eu
  set -o pipefail
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  base="$BACKUP_DIR/cura-$stamp"
  trap 'rm -f "$base"-*.partial' EXIT
  trap 'exit 143' TERM INT
  log "début ($stamp)"
  pg_dump --format=custom --compress=6 --no-owner | encrypt "$base-db.dump.age.partial"
  tar -C "$DOCUMENTS_DIR" -cf - . | encrypt "$base-documents.tar.age.partial"
  mv "$base-db.dump.age.partial" "$base-db.dump.age"
  mv "$base-documents.tar.age.partial" "$base-documents.tar.age"
  date -u +%Y-%m-%dT%H:%M:%SZ > "$BACKUP_DIR/last-success"
  log "terminée : $(du -h "$base-db.dump.age" | cut -f1) base, $(du -h "$base-documents.tar.age" | cut -f1) documents"
)

prune() {
  find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'cura-*.age' -o -name 'cura-*.partial' \) -mtime +"$BACKUP_RETENTION_DAYS" -exec rm -f {} +
}

seconds_until_next_run() {
  now="$(date +%s)"
  next="$(date -d "$(date +%Y-%m-%d) $BACKUP_TIME" +%s)"
  [ "$next" -gt "$now" ] || next=$((next + 86400))
  echo $((next - now))
}

case "${1:-daemon}" in
  once)
    backup_once
    prune
    ;;
  daemon)
    # Restes d'une sauvegarde coupée net (arrêt du serveur en pleine nuit) : jamais pris pour complets.
    find "$BACKUP_DIR" -maxdepth 1 -type f -name 'cura-*.partial' -exec rm -f {} +
    log "planifiée chaque jour à $BACKUP_TIME (${TZ:-UTC}), conservée $BACKUP_RETENTION_DAYS jours"
    while :; do
      sleep "$(seconds_until_next_run)"
      # Un échec est journalisé et retenté le lendemain ; le contrôle de santé le signale entre-temps.
      # Appel simple (pas dans « || ») : sinon « set -e » serait ignoré dans la sauvegarde.
      set +e
      backup_once
      status=$?
      set -e
      [ "$status" -eq 0 ] || log "ÉCHEC de la sauvegarde (code $status)"
      prune
    done
    ;;
  *)
    echo "usage : cura-backup [daemon|once]" >&2
    exit 2
    ;;
esac
