# Cura : gestion de cabinet médical

Cura est le logiciel d'un cabinet médical au Maroc. Il est fait de deux applications reliées à un
même serveur :

- **l'application cabinet** (navigateur) pour le médecin, la secrétaire, le remplaçant et le stagiaire ;
- **l'application patient** (téléphone Android et iPhone), en français et en darija.

Tout ce que le patient fait sur son téléphone apparaît aussitôt au cabinet, et inversement.

## Ce que fait l'application

### Au cabinet

| Section | Ce qu'on y fait |
|---|---|
| **File d'attente** | Patient en consultation, salle d'attente dans l'ordre d'appel, patients attendus, créneaux libres de la journée. Arrivé, appeler, terminer, absent, reparti. Patient sans rendez-vous. Retard du médecin annoncé aux patients en un clic (heures de passage décalées à l'écran). Mise à jour en direct sur tous les postes, lecture seule si internet coupe. |
| **Agenda** | Journée ou semaine du médecin, réserver, déplacer, confirmer, annuler. Liste d'attente : une place libérée est proposée au premier patient inscrit. |
| **Patients** | Recherche par nom ou téléphone, dossier, historique des visites, famille. Le médecin seul voit le dossier médical : profil santé (allergies, antécédents, traitements, opérations, vaccins, avec suggestions pendant la saisie), mesures, comptes rendus, documents. |
| **Ordonnances et documents** | Ordonnance, arrêt de travail, certificat, lettre d'orientation sur le papier à en-tête du médecin, avec QR code de vérification. Liste des médicaments du Maroc avec saisie automatique et alerte si le patient a une allergie connue. |
| **Caisse** | Note d'honoraires par visite, paiement en une ou plusieurs fois, gratuité avec motif. Rien ne s'efface : une erreur s'annule avec un motif. |
| **Dossiers à rapprocher** | Un patient déjà suivi s'inscrit dans l'application : Cura le repère, la secrétaire vérifie et réunit les deux dossiers. |
| **Tableau de bord** | Activité du médecin, rendez-vous, absences, estimation des revenus (médecin seulement). |
| **Réglages** | Premiers pas guidés, soins et tarifs, créneaux, jours fériés et congés, profil et papier à en-tête, équipe (secrétaire, remplaçant et stagiaire avec une période d'accès datée). |

Le médecin et la secrétaire peuvent aussi s'envoyer un appel interne en un clic (« Pouvez-vous venir ? », « J'arrive »).

### Sur le téléphone du patient

- Voir les médecins, les soins, les prix et les créneaux libres, **sans compte**.
- S'inscrire, réserver, déplacer ou annuler un rendez-vous, s'inscrire en liste d'attente.
- Gérer les rendez-vous de ses proches (enfants, parents âgés) depuis un seul compte.
- Recevoir les rappels (la veille et 2 heures avant) et les messages du cabinet (retard, place libérée, document envoyé).
- Tenir son carnet de santé : allergies, antécédents, traitements, vaccins, mesures, documents.
- Télécharger toutes ses données ou demander la suppression de son compte (loi 09-08).

### Sécurité et confidentialité

- **Connexion en deux étapes** pour le personnel : mot de passe, puis code à 6 chiffres reçu par email (option « ordinateur de confiance » pendant 30 jours).
- **Mot de passe oublié** pour tout le monde, par lien email valable 30 minutes.
- **Secret médical** : la secrétaire n'a jamais accès aux données de santé. Chaque consultation et modification d'un dossier médical est tracée.
- Compte désactivé ou mot de passe changé : toutes les sessions sont coupées immédiatement.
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

Ouvrez **http://localhost:8080/installation**, saisissez le code, le nom du cabinet et le médecin
titulaire (son email et son mot de passe). Le logiciel est vierge : vous commencez directement
avec vos vraies données. Il n'y a pas de compte administrateur : le médecin titulaire gère tout.
La page « Premiers pas » le guide ensuite : soins et tarifs, horaires, secrétaire, jours fériés.

| Adresse | Ce que c'est |
|---|---|
| http://localhost:8080 | L'application cabinet |
| http://localhost:8025 | La boîte email de test : en local, les emails (codes de connexion, rappels) arrivent ici au lieu de partir sur internet |

Ensuite, chaque jour : `pnpm start` pour démarrer, `pnpm stop` pour arrêter. Les données sont
gardées entre deux démarrages.

## Utiliser l'application patient sur un téléphone

**Pour les patients du cabinet**, l'application s'installe comme n'importe quelle application,
une fois publiée sur le Play Store (Android) et l'App Store (iPhone). Le patient :

1. installe l'application, puis choisit **« Créer un compte »** (nom, date de naissance, téléphone, email) ;
2. choisit un médecin, un soin et un créneau, puis confirme : la secrétaire voit le rendez-vous aussitôt ;
3. reçoit les rappels et peut confirmer sa présence depuis la notification ;
4. le jour J, suit sa place dans la file d'attente et l'heure de passage prévue.

Un patient déjà suivi au cabinet qui s'inscrit retrouve son historique dès que la secrétaire a
validé le rapprochement des dossiers.

**Pour essayer sur votre propre téléphone** (même Wi-Fi que le PC) :

```powershell
pnpm start --telephone      # le serveur devient joignable depuis le Wi-Fi
pnpm mobile                 # dans un autre terminal : affiche un QR code
```

Scannez le QR code avec l'application de développement Cura installée sur le téléphone. Elle se
construit une fois avec un compte Expo gratuit :
`npx eas-cli build --profile development --platform android`, dans le dossier `apps/mobile`. Sous Windows, le réseau Wi-Fi doit être en profil « Privé ».

## Maturité et performance

| Indicateur | Valeur |
|---|---|
| Tests automatiques | **1 200** : serveur 748, application cabinet 248, application mobile 120, règles partagées 93 |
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

```powershell
pnpm db:up                           # bases de test (Docker)
pnpm test                            # tous les tests
pnpm e2e                             # tests navigateur sur une installation vierge isolée
pnpm lint:typography                 # aucun tiret cadratin dans le projet
pnpm --filter @cura/web dev          # application cabinet avec rechargement à chaud
pnpm --filter @cura/api seed:demo    # données de démonstration (installation locale uniquement)
```

Documentation de l'API : http://localhost:8080/docs.

## Sources des données

Liste des médicaments : « Référentiel des médicaments » de la CNOPS, publié sur
[data.gov.ma](https://data.gov.ma/data/dataset/referentiel-des-medicaments) (mise à jour du
18/12/2017), sous licence [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). Les médicaments
plus récents s'écrivent à la main.
