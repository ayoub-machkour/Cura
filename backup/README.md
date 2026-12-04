# Sauvegardes automatiques

Le service `backup` de `docker-compose.prod.yml` sauvegarde chaque nuit (à `BACKUP_TIME`, 02:30 par défaut, heure du Maroc) :

- la base PostgreSQL (`cura-<date>-db.dump.age`) ;
- les documents des patients (`cura-<date>-documents.tar.age`).

Les fichiers sont écrits dans `BACKUP_DIR` (par défaut `./backups` sur le serveur) et gardés `BACKUP_RETENTION_DAYS` jours (14 par défaut).

## Chiffrement

Les sauvegardes contiennent des données de santé. Elles sont chiffrées avec [age](https://age-encryption.org) pour une **clé publique**. Le serveur peut donc écrire des sauvegardes, mais il ne peut pas les relire. Seule la clé privée, gardée hors du serveur, permet de les restaurer. Une sauvegarde volée (disque, copie hors site) reste illisible.

Rien n'est écrit en clair : la base et les fichiers passent directement de `pg_dump` / `tar` au chiffrement.

### Mise en place (une fois)

1. Sur un poste de confiance, **pas sur le serveur** :

   ```sh
   age-keygen -o cura-backup-key.txt
   ```

2. Rangez `cura-backup-key.txt` en lieu sûr, en deux exemplaires (coffre, clé USB chiffrée). **Sans ce fichier, aucune sauvegarde ne peut être restaurée.**
3. Copiez la ligne `Public key: age1…` dans `.env.production` :

   ```sh
   BACKUP_AGE_RECIPIENT=age1...
   ```

4. Démarrez ou mettez à jour la stack :

   ```sh
   docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
   ```

5. Faites une première sauvegarde tout de suite pour vérifier :

   ```sh
   docker compose -f docker-compose.prod.yml --env-file .env.production run --rm backup once
   ```

## Copie hors du serveur

Une sauvegarde qui reste sur le même disque que la base ne protège ni d'une panne de disque, ni d'un vol, ni d'un incendie. Copiez `BACKUP_DIR` ailleurs chaque jour : disque externe, NAS, ou stockage distant (`rclone`, `rsync`). Les fichiers sont chiffrés, donc la copie ne demande pas de précaution particulière.

## Surveillance

Le conteneur est `healthy` tant que la dernière sauvegarde complète a moins de 26 h. Pour le vérifier :

```sh
docker compose -f docker-compose.prod.yml ps backup
docker compose -f docker-compose.prod.yml logs backup
```

Une sauvegarde en échec n'est jamais laissée à moitié : soit les deux fichiers sont complets, soit aucun n'est créé. Le service réessaie la nuit suivante.

## Restauration

**Ceci remplace la base et les documents actuels.** Si les données actuelles peuvent encore servir, faites d'abord une sauvegarde (`run --rm backup once`).

```sh
backup/restore.sh /chemin/cura-backup-key.txt \
  backups/cura-20270115T013000Z-db.dump.age \
  backups/cura-20270115T013000Z-documents.tar.age
```

Le script :

1. demande une confirmation ;
2. arrête l'API ;
3. restaure la base, puis les documents (propriétaires et droits conservés) ;
4. relance l'API.

**Testez une restauration régulièrement**, par exemple chaque trimestre, sur une machine de test. Une sauvegarde jamais restaurée n'est pas une sauvegarde vérifiée.
