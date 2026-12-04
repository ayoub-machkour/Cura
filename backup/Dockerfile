# Sauvegardes automatiques : pg_dump (même version majeure que la base) + age (chiffrement).
FROM postgres:17-alpine
RUN apk add --no-cache age tzdata
COPY backup.sh /usr/local/bin/cura-backup
RUN chmod 755 /usr/local/bin/cura-backup
ENTRYPOINT ["/usr/local/bin/cura-backup"]
CMD ["daemon"]
