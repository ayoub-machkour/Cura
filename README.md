# Cura : gestion de cabinet médical

Cura est le logiciel d'un cabinet médical au Maroc. Il est fait de deux applications reliées à un
même serveur :

- **l'application cabinet** (navigateur) pour le médecin, la secrétaire, le remplaçant et le stagiaire ;
- **l'application patient** (téléphone Android et iPhone), en français et en darija.

Tout ce que le patient fait sur son téléphone apparaît aussitôt au cabinet, et inversement.

## Ce que fait l'application

### Pour la secrétaire (application cabinet)

À chaque connexion, la secrétaire est accueillie par son prénom (« Bonjour Salma, bienvenue sur
Cura ! ») et remerciée pour son travail auprès des patients. Elle arrive directement sur la file
d'attente du jour.

**Accueillir les patients**
- Voir d'un coup d'œil la journée : le patient en consultation, la salle d'attente dans l'ordre d'appel, les patients attendus et **les créneaux encore libres aujourd'hui**.
- Marquer un patient arrivé, absent ou reparti sans consulter.
- Ajouter un **patient sans rendez-vous** : il entre en salle d'attente et passe dans les trous de l'agenda.
- Le médecin a du retard ? Un clic prévient tous les patients du jour sur leur téléphone, avec leur nouvelle heure de passage. Ceux qui n'ont pas l'application sont listés avec leur numéro, pour les appeler.
- Tout se met à jour en direct sur tous les postes. Si internet coupe, le programme du jour reste affiché.

**Gérer l'agenda**
- Agenda du jour ou de la semaine : réserver, déplacer, confirmer, annuler un rendez-vous.
- Liste d'attente : quand une place se libère, elle est proposée automatiquement au premier patient inscrit.

**Gérer les dossiers**
- Rechercher un patient par nom ou téléphone (tapé comme on le dicte : « 06 12 … »), créer et modifier son dossier.
- **Donner l'accès à l'application** : la secrétaire génère un code d'activation depuis la fiche du patient. Le patient saisit ce code et sa date de naissance dans l'application, et retrouve aussitôt tout son dossier sur son téléphone.
- Rapprocher les dossiers : un patient déjà suivi s'inscrit seul dans l'application, Cura le repère, la secrétaire vérifie et réunit les deux dossiers en un clic.

**Encaisser (Caisse)**
- Le médecin indique les actes réalisés en fin de consultation : l'accueil est prévenu aussitôt et encaisse.
- Paiement en espèces, carte, chèque ou virement, en une ou plusieurs fois (le reste à payer est suivi), ou visite gratuite avec un motif (contrôle, famille, confrère).
- Chaque jour : total encaissé, notes du jour, reste à encaisser, répartition par moyen de paiement, et les restes des jours précédents.
- Rien ne s'efface : un paiement mal saisi s'annule avec un motif, et on voit qui l'a annulé.

**La secrétaire ne voit jamais les données médicales** (secret médical).

### Pour le médecin (application cabinet)

Le médecin fait tout ce que fait la secrétaire, et en plus :

À chaque connexion, le médecin titulaire est accueilli par son nom (« Bonjour Dr Bennani,
bienvenue sur Cura ! »), remercié d'avoir choisi Cura pour son cabinet, avec des vœux de bonne
santé et de bonne journée (ou de bonne soirée).

**Consulter**
- Le dossier médical complet : allergies, antécédents, traitements, opérations, vaccins (avec suggestions pendant la saisie), mesures, documents, comptes rendus de consultation.
- Rédiger une **ordonnance**, un arrêt de travail, un certificat ou une lettre d'orientation. Les médicaments du Maroc se proposent pendant la saisie, et une alerte apparaît si le patient y est allergique.
- Le document s'imprime sur son papier à en-tête avec un QR code de vérification, et arrive aussi dans l'application du patient.

**Personnaliser**
- Son papier à en-tête : **logo, cachet, signature**, coordonnées et informations du cabinet.
- Ses **soins et leurs prix** (consultation, contrôle, ECG…), avec la durée de chacun.
- Ses créneaux de consultation, ses **congés** et les **jours fériés** (aucun rendez-vous possible ces jours-là). L'ordre est guidé pour éviter tout chevauchement : on déclare d'abord les congés, puis on ouvre les créneaux, et les jours fermés sont sautés. Un congé ajouté plus tard retire lui-même les créneaux libres et liste les rendez-vous déjà pris. Un congé annulé propose d'ouvrir les créneaux de ces jours en un clic.

**Diriger le cabinet**
- Créer les comptes de la **secrétaire**, d'un **remplaçant** ou d'un **stagiaire**, avec une période d'accès datée pour le remplaçant et le stagiaire.
- Voir le **journal d'activité** de chaque membre de l'équipe : qui a fait quoi, et quand.
- Désactiver un compte : l'accès est coupé immédiatement, sur tous les appareils.
- **Tableau de bord** : patients reçus, nouveaux patients, revenu estimé, taux de remplissage, absences, annulations, attente moyenne, durée de consultation, part des rendez-vous pris depuis l'application.
- **Messages rapides avec la secrétaire** : messages prêts à envoyer en un clic (« Pouvez-vous venir ? », « J'arrive »).

### Pour le patient (application sur téléphone, en français ou en darija)

**Prendre rendez-vous**
- Voir les médecins, **leur profil**, les soins, les prix et les créneaux libres, sans même créer de compte.
- Créer son compte avec son email, **ou** activer son dossier existant avec le code reçu au cabinet et sa date de naissance.
- Réserver, déplacer ou annuler un rendez-vous, s'inscrire en liste d'attente.
- Le jour J : voir sa place dans la file d'attente et son heure de passage prévue, et ouvrir **l'itinéraire** vers le cabinet.

**Recevoir**
- Des **notifications** : rappel la veille et 2 heures avant (avec un bouton pour confirmer sa présence), retard du médecin, place libérée.
- Après chaque consultation, **ce que le médecin a écrit pour lui**, ses **ordonnances** et ses documents, directement dans l'application.

**Suivre sa santé et celle de sa famille**
- Remplir son carnet de santé : problèmes de santé, médicaments, allergies, vaccins, mesures, documents. Le médecin le voit avant la consultation.
- **Ajouter les membres de sa famille** (ses enfants, un parent âgé) et gérer leurs dossiers et leurs rendez-vous depuis son seul compte.
- Télécharger toutes ses données ou demander la suppression de son compte (loi 09-08).

### Sécurité et confidentialité

- **Connexion en deux étapes** pour le personnel : mot de passe, puis code à 6 chiffres reçu par email (avec l'option « ordinateur de confiance » pendant 30 jours).
- **Mot de passe oublié** pour tout le monde, par lien email valable 30 minutes.
- Chaque consultation et chaque modification d'un dossier médical est tracée.
- Mot de passe changé ou compte désactivé : toutes les sessions sont coupées immédiatement.
- **Sauvegarde chiffrée** chaque nuit, et **alerte par email** si quelque chose tombe en panne.

## Installer et démarrer

### Ce qu'il faut installer (une seule fois)

| Logiciel | Pourquoi | Où le trouver |
|---|---|---|
| **Docker Desktop** | **Obligatoire.** Il fait tourner la base de données, le serveur et l'application. | https://www.docker.com/products/docker-desktop |
| **Node.js 22.12 ou plus récent** | Lance les commandes du projet. | https://nodejs.org |
| **Git** | Récupère le projet. | https://git-scm.com |

Après l'installation de Node.js, activez pnpm une fois (pnpm est le gestionnaire de paquets du
projet, plus rapide que npm) :

```powershell
corepack enable
```

### Installer le projet

```powershell
git clone https://github.com/ayoub-machkour/Cura.git
cd Cura
pnpm install
```

`pnpm install` installe **toutes** les dépendances du projet (serveur, application cabinet,
application mobile) en une seule commande. Sous PowerShell, si `pnpm` est refusé, tapez
`pnpm.cmd` à la place.

### Démarrer

Lancez Docker Desktop, puis :

```powershell
pnpm start
```

Au premier lancement, `pnpm start` :

1. crée le fichier `.env` avec des mots de passe tirés au hasard, propres à votre poste ;
2. construit et démarre tout (base de données, serveur, application) ;
3. affiche l'adresse de la page d'installation et son code.

Ouvrez **http://localhost:8088/installation**, saisissez le code, le nom du cabinet et le médecin
titulaire (son email et son mot de passe). Le logiciel est vierge : vous commencez directement
avec vos vraies données. Il n'y a pas de compte administrateur : le médecin titulaire gère tout.
Pour préparer le cabinet, le médecin passe ensuite par ces pages du menu :

1. **Profil et cabinet** : sa présentation et l'adresse du cabinet ;
2. **Soins et tarifs** : consultation, contrôle… avec leur durée et leur prix ;
3. **Créneaux** : ses horaires de consultation ;
4. **Équipe** : le compte de la secrétaire ;
5. **Jours fériés et congés**.

| Adresse | Ce que c'est |
|---|---|
| http://localhost:8088 | L'application cabinet |
| http://localhost:8025 | La boîte email de test : en local, les emails (codes de connexion, rappels) arrivent ici au lieu de partir sur internet |

Cura utilise le port 8088 et non 8080 : beaucoup d'outils occupent déjà 8080 (laboratoires de test comme DVWA, Tomcat, Jenkins, Docker lancé dans WSL...), et un port déjà pris empêche Cura de démarrer.

Ensuite, chaque jour : `pnpm start` pour démarrer, `pnpm stop` pour arrêter. Les données sont
gardées entre deux démarrages.

Dans Docker Desktop, le groupe **cura** contient ces conteneurs :

| Conteneur | Rôle |
|---|---|
| `nginx-1` (port 8088) | L'application cabinet dans le navigateur |
| `api-1` | Le serveur |
| `postgres-1` (5432), `redis-1` (6379) | La base de données et le cache |
| `mailpit-1` | La boîte email de test |
| `migrate-1` | Met à jour la structure de la base à chaque démarrage, puis s'arrête. **Il est normal de le voir arrêté** (« Exited (0) » : tout s'est bien passé). Le serveur attend sa fin pour démarrer. |
| `postgres-test-1` (5433), `redis-test-1` (6380) | Base et cache séparés, réservés aux tests automatiques : ils ne touchent jamais vos vraies données |

## Utiliser l'application patient sur un téléphone

**Pour les patients du cabinet**, l'application s'installe comme n'importe quelle application,
une fois publiée sur le Play Store (Android) et l'App Store (iPhone). Le patient :

1. installe l'application, puis choisit **« Créer un compte »** (nom, date de naissance, téléphone, email) ;
2. choisit un médecin, un soin et un créneau, puis confirme : la secrétaire voit le rendez-vous aussitôt ;
3. reçoit les rappels et peut confirmer sa présence depuis la notification ;
4. le jour J, suit sa place dans la file d'attente et l'heure de passage prévue.

Un patient déjà suivi au cabinet qui s'inscrit retrouve son historique dès que la secrétaire a
validé le rapprochement des dossiers.

### Essayer sur votre propre téléphone Android

L'application Expo Go du Play Store **ne suffit pas** : Cura utilise des modules qu'elle ne
contient pas. On construit donc une fois sa propre application de test (un fichier APK), puis on
s'en sert à chaque essai.

**Une seule fois : construire et installer l'APK**

1. Créez un compte gratuit sur [expo.dev](https://expo.dev/signup).
2. Dans un terminal, à la racine du projet :

   ```powershell
   cd apps/mobile
   npx eas-cli login                                            # email et mot de passe Expo
   npx eas-cli build --profile development --platform android
   ```

   La construction se fait sur les serveurs d'Expo (environ 15 minutes). Répondez **oui** aux
   questions (création du projet, clé de signature Android). Si le projet appartient à un autre
   compte Expo, supprimez les lignes `owner` et `projectId` de `apps/mobile/app.json`, puis
   lancez `npx eas-cli init` avant la construction.
3. À la fin, un lien et un QR code s'affichent. Ouvrez-les **avec le téléphone**, téléchargez
   l'APK et installez-le (Android demande d'autoriser l'installation depuis le navigateur).
   L'application « Cura » apparaît sur le téléphone.

**À chaque essai**

1. Le téléphone et le PC sont sur le **même Wi-Fi**. Sous Windows, ce réseau doit être en
   profil « Privé » (Paramètres > Réseau et Internet > Wi-Fi).
2. Sur le PC, deux terminaux à la racine du projet :

   ```powershell
   pnpm start --telephone      # le serveur devient joignable depuis le Wi-Fi
   pnpm mobile                 # affiche un QR code
   ```

3. Ouvrez l'application Cura sur le téléphone, touchez **« Scan QR code »** et scannez le QR
   code affiché par `pnpm mobile`. L'application patient s'ouvre, reliée à votre cabinet.

## Maturité et performance

| Indicateur | Valeur |
|---|---|
| Tests automatiques | **1 200** : serveur 748, application cabinet 244, application mobile 120, règles partagées 93 |
| Tests dans un vrai navigateur | 9 parcours complets sur une installation vierge (connexion avec code, salle d'attente, agenda, rapprochement de dossiers…) |
| Vérification à chaque modification | Typage, tous les tests, construction des images, analyse des dépendances et recherche de secrets (GitHub Actions) |
| Base de données | 44 migrations versionnées, chacune réversible ; les règles importantes sont aussi garanties par la base |

**Mesures de charge** (poste Windows avec Docker Desktop, à titre indicatif) :

| Scénario | Résultat |
|---|---|
| 200 patients réservent 20 créneaux au même instant | 20 réservations, 180 refus avec créneaux proposés à la place, 0 erreur, **0 double réservation** |
| 50 patients lancent chacun 5 réservations simultanées | exactement 3 rendez-vous par patient (limite respectée) |
| Charge mixte, 25 requêtes simultanées | environ 500 requêtes par seconde, 95 % en moins de 113 ms |

Un cabinet génère quelques requêtes par seconde : la marge est très large. Au-delà de la
capacité, le système ralentit sans erreur ni incohérence.

## Mise en production

Sur un serveur (VPS) avec un nom de domaine :

1. copier `.env.production.example` en `.env.production` et remplir chaque valeur `change-me` ;
2. renseigner un **fournisseur d'emails** (`SMTP_*`, obligatoire : sans lui, le personnel ne reçoit pas son code de connexion), l'adresse des alertes (`ALERT_EMAIL_TO`) et la clé des sauvegardes ([backup/README.md](backup/README.md)) ;
3. déposer le certificat HTTPS dans `nginx/certs/` (`fullchain.pem`, `privkey.pem`) ;
4. lancer `docker compose -f docker-compose.prod.yml --env-file .env.production up -d`.

Avant d'accueillir de vrais patients : déclaration à la CNDP (loi 09-08) et choix d'un
hébergement adapté aux données de santé.

## Pour les développeurs

Monorepo pnpm, 100 % TypeScript. Les règles de validation sont écrites une seule fois
(`packages/shared`) et appliquées par le serveur, les deux applications et la base de données.

| Dossier | Contenu |
|---|---|
| `apps/api` | Serveur : Fastify, PostgreSQL, Redis, Socket.io |
| `apps/web` | Application cabinet : React, Vite |
| `apps/mobile` | Application patient : Expo, React Native |
| `packages/shared` | Règles, schémas et textes partagés |
| `packages/db/migrations` | Migrations SQL |
| `nginx`, `backup` | Serveur web et sauvegardes de production |

### Lancer les tests

Les tests n'utilisent jamais vos vraies données : ils ont leur propre base (`postgres-test`,
port 5433) et leur propre cache (`redis-test`, port 6380), vidés à chaque arrêt. Aucun fichier à
créer : les réglages de test sont dans `.env.test.example` (valeurs factices).

Avec Docker Desktop lancé, à la racine du projet :

```powershell
pnpm db:up               # 1. démarre les bases de test (une fois par session)
pnpm typecheck           # 2. vérifie les types de tout le projet
pnpm test                # 3. tous les tests : serveur, application cabinet, application patient, règles partagées
pnpm e2e                 # 4. parcours complets dans un vrai navigateur, sur une installation vierge isolée
pnpm backup:test         # 5. sauvegarde puis restauration réelles (après « pnpm e2e --keep »)
pnpm lint:typography     # aucun tiret cadratin dans le projet
```

Pour une seule partie : `pnpm --filter @cura/api test` (ou `@cura/web`, `@cura/mobile`,
`@cura/shared`). Pour un seul fichier : `pnpm --filter @cura/web exec vitest run src/features/slots`.

`pnpm e2e` construit et démarre une installation séparée (http://localhost:18081, emails sur
http://localhost:18025), joue les 9 parcours, puis l'arrête. Avec `pnpm e2e --keep`, elle reste
démarrée pour regarder ce qui s'est passé.

Sous Windows, ouvrez le terminal dans `C:\Users\...` avec un **C majuscule** : si le chemin
commence par `c:\`, les tests de l'application cabinet échouent avec « Invalid hook call »
(React chargé deux fois).

Les mêmes vérifications tournent sur GitHub à chaque envoi (onglet **Actions**).

### Autres commandes

```powershell
pnpm --filter @cura/web dev          # application cabinet avec rechargement à chaud
pnpm --filter @cura/api seed:demo    # données de démonstration (installation locale uniquement)
```

Documentation de l'API : http://localhost:8088/docs.

## Sources des données

Liste des médicaments : « Référentiel des médicaments » de la CNOPS, publié sur
[data.gov.ma](https://data.gov.ma/data/dataset/referentiel-des-medicaments) (mise à jour du
18/12/2017), sous licence [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). Les médicaments
plus récents s'écrivent à la main.
