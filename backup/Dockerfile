# Sauvegardes automatiques : pg_dump (même version majeure que la base) + age (chiffrement).
FROM postgres:17-alpine
# Correctifs de sécurité du système appliqués à chaque build (second passage si apk s'est mis à jour
# lui-même). gosu retiré : il ne sert qu'à démarrer le serveur PostgreSQL, jamais pg_dump.
RUN (apk upgrade --no-cache || apk upgrade --no-cache) \
 && apk add --no-cache age tzdata \
 && rm -f /usr/local/bin/gosu
COPY backup.sh /usr/local/bin/cura-backup
RUN chmod 755 /usr/local/bin/cura-backup
ENTRYPOINT ["/usr/local/bin/cura-backup"]
CMD ["daemon"]
