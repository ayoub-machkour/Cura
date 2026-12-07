# Cura — Gestion de cabinet médical

Monorepo **pnpm + Turborepo**, 100 % TypeScript : API Fastify, PostgreSQL, Redis, Nginx, application cabinet React.
Les contrats d'API et les règles de validation (Zod) sont partagés entre le serveur,
l'application cabinet et l'application mobile.

## Démarrage rapide

Prérequis : Node ≥ 22.12, pnpm 9 (`corepack enable`), Docker Desktop.

```bash
pnpm install
cp .env.example .env                 # puis remplacer les valeurs « change-me »

# Option A — tout dans Docker (bases, Redis, migrations, API, Nginx + application cabinet)
docker compose up -d --build
# → http://localhost:8080/installation : code affiché dans les journaux de l'API, cabinet, médecin titulaire
pnpm --filter @cura/api seed:demo    # facultatif : données de démonstration (voir plus bas)
# → Application cabinet : http://localhost:8080
# → API : http://localhost:8080/api/v1   Swagger : http://localhost:8080/docs

# Option B — infrastructure dans Docker, API en local (rechargement à chaud)
pnpm db:up                           # postgres, postgres-test, redis, redis-test
pnpm db:migrate                      # applique les migrations sur cura_dev
pnpm --filter @cura/api dev          # → http://localhost:3000/docs

# Application cabinet avec rechargement à chaud (passe par Nginx : docker compose démarré)
pnpm --filter @cura/web dev          # → http://localhost:5173
```

### Voir l'installation d'un cabinet vide

`pnpm try:install` démarre une copie **vide et isolée** de l'application (port 8081, jamais la base de dev) et
affiche l'adresse `http://localhost:8081/installation` avec le code d'installation. `pnpm try:install --stop`
l'arrête et efface ses données.

### Données de démonstration

Pas de compte administrateur : le médecin titulaire administre son cabinet. Installez d'abord le cabinet
(`/installation`) avec le médecin `dr.benali@demo.cura.ma`, puis `pnpm --filter @cura/api seed:demo` crée, **via
l'API et avec le compte de ce médecin** (toutes les règles métier s'appliquent), un compte secrétariat, trois soins, trois semaines de créneaux, douze patients, des rendez-vous et deux
patients sans rendez-vous en salle d'attente. Ré-exécutable sans doublon ; refuse toute API non locale.

| Rôle | Email | Mot de passe |
|---|---|---|
| Secrétariat | `accueil@demo.cura.ma` | `demo-cura-cabinet` (ou `DEMO_PASSWORD`) |
| Médecin | `dr.benali@demo.cura.ma` | celui choisi à l'installation (`SEED_PASSWORD`, par défaut `demo-cura-cabinet`) |

`pnpm --filter @cura/api seed:patients` ajoute ensuite 300 patients fictifs (`SEED_PATIENTS=1000` pour plus), des
rendez-vous et une liste d'attente, avec le même compte médecin.

## Architecture

```
cura/
├── apps/api/                       Fastify + PostgreSQL + Redis
│   ├── Dockerfile                  build multi-étapes, utilisateur non-root, tini
│   ├── src/
│   │   ├── main.ts                 démarrage + arrêt propre (SIGTERM)
│   │   ├── app.ts                  plugins, sécurité, routes /api/v1
│   │   ├── container.ts            composition root (injection de dépendances)
│   │   ├── migrate.ts              CLI de migration
│   │   ├── config/env.ts           validation Zod des variables d'environnement
│   │   ├── common/                 erreurs métier, pagination, sécurité (hash, JWT)
│   │   ├── http/                   auth-guard (RBAC + CSRF), cookies, helmet/CORS/rate-limit, Swagger, erreurs
│   │   ├── infra/                  pool PostgreSQL, transactions, migrateur, Redis, logger
│   │   └── modules/<domaine>/
│   │       ├── *.routes.ts         CONTRÔLEUR : schémas Zod, rôles, délégation au service
│   │       ├── *.service.ts        LOGIQUE MÉTIER : aucun SQL, aucun objet HTTP
│   │       └── *.repository.ts     ACCÈS DONNÉES : SQL paramétré uniquement
│   └── test/{unit,integration}/
├── apps/web/                       application cabinet (React + Vite)
│   ├── Dockerfile                  build → image Nginx qui sert l'application
│   └── src/
│       ├── app/                    routes (pages chargées à la demande), coquille, gardes, menu par rôle
│       ├── components/ui/          bouton, champ, carte, badge, fenêtre, alertes…
│       ├── components/form/        formulaires validés par les schémas partagés
│       ├── features/<section>/     file, agenda, patients, rapprochements, soins, créneaux, personnel
│       ├── lib/                    client API (session, CSRF), temps réel, dates, téléphone
│       └── test/                   API simulée (MSW), socket simulé, rendu de l'application réelle
├── packages/
│   ├── shared/                     constraints.ts (règles) + schémas Zod partagés
│   └── db/migrations/              NNNN_nom.up.sql / NNNN_nom.down.sql
├── nginx/                          reverse proxy (dev HTTP, prod TLS)
├── docker-compose.yml              développement
└── docker-compose.prod.yml         production
```

Modules : `auth`, `patients`, `doctors`, `appointment-types`, `slots`, `booking`, `visits` (parcours de visite), `queue` (file d’attente), `realtime` (Socket.io + relais outbox), `health`.

## Application cabinet

Application web du **personnel** (accueil, médecins), en français, servie par Nginx sur la
**même origine** que l'API : cookies de session `SameSite=Strict`, aucune règle CORS à ouvrir.

| Section | Rôles | Ce qu'on y fait |
|---|---|---|
| File d'attente | tous | En consultation, salle d'attente (à l'heure, sans RDV, en avance), attendus du jour. Arrivé, appeler, terminer, absent, reparti. Patient sans rendez-vous. **En direct** (Socket.io). |
| Agenda | tous | Journée du médecin (fuseau du cabinet) : créneaux libres et rendez-vous avec le téléphone du patient. Réserver, confirmer, annuler. |
| Patients | tous | Recherche par nom ou téléphone (« 06 12… »), dossier, rendez-vous et historique, compte famille, code d'activation de l'app, doublon. **Profil médical : médecin uniquement.** |
| Dossiers à rapprocher | tous | Inscriptions dans l'app correspondant à un dossier existant : comparaison côte à côte, fusion confirmée. |
| Premiers pas | titulaire | Juste après l'installation : profil, soins, horaires, secrétaire, jours fériés ; chaque étape se coche d'elle-même. |
| Soins et tarifs | médecin | Durée, tarif (saisi en dirhams, envoyé en centimes), couleur, réservable en ligne ou non. |
| Créneaux | accueil, titulaire | Ouverture des créneaux d'une période et de jours choisis. |
| Équipe | titulaire | Secrétariat (comptes, désactivation immédiate), remplaçants et stagiaires avec une **période datée** (un an au plus) : modifier les dates, mettre fin à l’accès (sessions coupées aussitôt). |

**Un cabinet, un médecin titulaire.** Tout le monde travaille sur l’agenda du titulaire, et les patients le réservent.
- **Remplaçant** : un médecin avec sa propre identité (n° d’inscription, d’où la traçabilité de qui a consulté), qui agit sur l’agenda du titulaire pendant sa période. Il ne gère ni les tarifs ni l’équipe.
- **Stagiaire** : consulte l’agenda, la file et les dossiers (profil médical en lecture seule) et enregistre les arrivées.
- Hors période, la connexion est refusée avec la date (« Votre accès a pris fin le … »). Les droits sont recalculés à chaque connexion et à chaque renouvellement de session.

**Notifications** : quand un patient réserve depuis l’application, le médecin et le secrétariat reçoivent une alerte (nom, date, soin, lien vers l’agenda), sur n’importe quelle page. La notification Windows est optionnelle, quand l’onglet est en arrière-plan. Chacun peut les désactiver depuis la cloche ; le réglage est mémorisé sur le poste.

**Principes**
- **Une règle, un endroit** : chaque formulaire valide avec le schéma Zod de `@cura/shared`, le même que l'API et
  que les contraintes de la base. Les erreurs de l'API (400 par champ, 409 métier) s'affichent sous le bon champ.
- **Le menu reflète les droits de l'API** ; une URL tapée à la main hors de son rôle affiche « Accès réservé ».
- **Concurrence** : chaque action sur un RDV envoie sa version ; si un collègue l'a modifié entre-temps, rien
  n'est écrasé et la vue est rechargée. Une réservation garde la même clé d'idempotence (double clic, coupure
  réseau) et propose les alternatives de l'API si le créneau vient d'être pris.
- **Session** : jeton d'accès renouvelé une seule fois pour toutes les requêtes en cours ; à la déconnexion ou à
  l'expiration, plus aucune donnée patient ne reste en mémoire. Le profil médical n'est jamais mis en cache.
- **Sécurité navigateur** : CSP stricte (aucun script externe ni en ligne), polices auto-hébergées,
  `X-Frame-Options: DENY`, HSTS en HTTPS.
- **Performance** : chaque section est chargée à la demande ; les bibliothèques sont dans des fichiers mis en
  cache un an (noms à empreinte), `index.html` n'est jamais mis en cache.

## Bases de données : dev, test et prod séparées

| Base | Conteneur | Port (127.0.0.1) | Persistance | Usage |
|---|---|---|---|---|
| `cura_dev` | `postgres` | 5432 | volume | développement |
| `cura_test` | `postgres-test` | 5433 | RAM (tmpfs) | tests automatisés |
| `cura_prod` | `docker-compose.prod.yml` | non exposé | volume dédié | production |

Les tests **refusent de démarrer** si la base visée ne se termine pas par `_test`, si `NODE_ENV` n'est pas `test`,
ou si le préfixe Redis ne contient pas `test` ([guard.ts](apps/api/test/integration/guard.ts)). Redis suit le même
schéma : `redis` (6379) pour le dev et `redis-test` (6380) pour les tests.

## Migrations

```bash
pnpm --filter @cura/api migrate up            # appliquer
pnpm --filter @cura/api migrate status        # état
pnpm --filter @cura/api migrate down 1        # annuler la dernière (interdit en production)
pnpm --filter @cura/api migrate:create add_x  # créer 0003_add_x.up.sql / .down.sql
```

- Chaque migration s'exécute dans sa propre transaction (tout ou rien).
- Un verrou consultatif empêche deux migrations simultanées (plusieurs conteneurs au déploiement).
- Une somme de contrôle bloque l'exécution si une migration **déjà appliquée** a été modifiée.
  Toute évolution passe par une nouvelle migration (exemple : `0002_auth` ajoute des FK sur des tables existantes).
- En Docker, le service `migrate` s'exécute avant l'API. L'API ne démarre que si les migrations ont réussi.

## Validation : une règle, deux remparts

[`packages/shared/src/constraints.ts`](packages/shared/src/constraints.ts) définit chaque règle une seule fois
(longueurs, regex E.164, noms, anti-XSS…) :

- **Zod** l'applique sur **toutes** les routes qui reçoivent des données (body, query, params), côté API et clients.
- **PostgreSQL** l'applique en `CHECK` / `DOMAIN` (`person_name`, `phone_e164`, `email_address`, `safe_text`…).
- Le test de contrat [`db-constraints.contract.test.ts`](apps/api/test/integration/db-constraints.contract.test.ts)
  vérifie que Zod et la base rendent **le même verdict** pour chaque règle.

Les champs hors schéma sont ignorés, ce qui empêche l'assignation de masse.

## Sécurité

| Mesure | Implémentation |
|---|---|
| En-têtes HTTP | `@fastify/helmet` : CSP `default-src 'none'`, nosniff, frameguard, referrer-policy, HSTS en prod |
| CORS | liste blanche explicite (`CORS_ORIGINS`), credentials, jamais `*` |
| XSS | rejet des balises HTML dans tout texte libre (Zod + domaine SQL `safe_text`), réponses JSON uniquement, CSP stricte, `Cache-Control: no-store` |
| Session | access token JWT HS256 de 15 min dans un cookie **httpOnly**, `SameSite=Strict`, `Secure` en prod |
| Refresh token | opaque, cookie **httpOnly** limité à `/api/v1/auth`, **stocké haché** (SHA-256), **rotation** à chaque usage, **réutilisation détectée** : toute la famille est révoquée |
| CSRF | double-submit (`cura_csrf` + en-tête `x-csrf-token`), comparaison à temps constant |
| Mots de passe | scrypt (N=2¹⁵, r=8), 12 caractères minimum, re-hachage transparent si les paramètres sont durcis |
| Mot de passe oublié | lien par email (personnel et patients) : jeton aléatoire **stocké haché**, valable 30 min, une seule fois, le dernier demandé annule les précédents ; réponse identique que le compte existe ou non ; une demande par minute et par compte ; le nouveau mot de passe ferme toutes les sessions et lève le verrouillage. Le jeton est après `#` dans le lien : jamais dans les journaux du serveur web |
| Double vérification | personnel (médecin, secrétariat, remplaçant, stagiaire) : après le mot de passe, un **code à 6 chiffres par email** (10 min, 5 essais, 5 codes par heure au plus par compte, stocké haché) ; l'email prévient si quelqu'un d'autre a le mot de passe. Option « ordinateur de confiance » 30 jours (cookie httpOnly, jeton haché, retiré à chaque changement de mot de passe). L'application mobile reste réservée aux patients. `LOGIN_CODE_REQUIRED=false` seulement pour une démonstration sans email |
| Force brute | verrouillage 15 min après 5 échecs, même réponse pour un email inconnu ou un mauvais mot de passe (pas d'énumération) |
| Rate limiting | Nginx (`limit_req`) + API (`@fastify/rate-limit` partagé via Redis), limite stricte sur login/register |
| RBAC | rôles `doctor`, `secretary`, `intern`, `patient` (pas de compte administrateur : le médecin titulaire administre le cabinet) : `app.authorize(...)` sur chaque route ; un patient n'accède qu'à ses données (404 et non 403 sur les données d'autrui) |
| SQL | requêtes paramétrées uniquement ; noms de colonnes dynamiques issus de listes blanches |
| Conteneurs | utilisateur non-root, système de fichiers en lecture seule, `cap_drop: ALL`, `no-new-privileges` (prod) ; ports dev liés à 127.0.0.1 |
| Secrets | `.env*` exclus de Git et de l'image Docker ; seuls les `*.example` sont versionnés |

## Logs

Logs JSON structurés (pino) en production, format lisible en dev (`LOG_PRETTY=true`).
- Chaque requête porte un `reqId`, généré par Nginx (`$request_id`) et transmis à l'API.
  Il est renvoyé au client dans `x-request-id` et figure dans chaque réponse d'erreur.
- Événements métier nommés (`auth.login_failed`, `appointment.booked`, `auth.refresh_reuse_detected`…).
- Données sensibles masquées : cookies, `authorization`, mots de passe, jetons.
  Les query strings ne sont pas loggées, car elles peuvent contenir un nom de patient.

## API (v1)

Documentation interactive sur **`/docs`** (OpenAPI 3.1 générée depuis les schémas Zod, désactivée en production).

| Méthode | Route | Rôles |
|---|---|---|
| POST | `/api/v1/auth/register` · `/login` · `/refresh` · `/logout` | public / session |
| GET | `/api/v1/auth/me` | connecté |
| GET/POST/PATCH | `/api/v1/patients[/:id]` (liste paginée + recherche `q`) | personnel |
| GET/PATCH | `/api/v1/patients/me` | patient |
| GET | `/api/v1/doctors[/:id]` | connecté (médecins créés par l'installation et l'équipe) |
| GET/POST/PATCH | `/api/v1/appointment-types[/:id]` | connecté / médecin (ses soins ; le titulaire, aussi les motifs communs) |
| GET | `/api/v1/doctors/:doctorId/slots` (disponibilités paginées) | connecté |
| POST | `/api/v1/doctors/:doctorId/slots/generate` | secrétaire, médecin titulaire (son agenda) |
| POST | `/api/v1/slots/:slotId/hold` (pré-réservation Redis) | patient |
| POST | `/api/v1/appointments` (201 · 200 rejeu · 409 + alternatives) | patient, personnel |
| POST | `/api/v1/appointments/:id/cancel` | propriétaire, personnel |
| GET | `/api/v1/appointments/me` (soi + famille, `?patientId=`) · `/api/v1/appointments` (agenda) | patient · personnel |
| POST | `/api/v1/appointments/:id/confirm` · `/check-in` · `/start` · `/complete` · `/no-show` | selon l’action (voir « File d’attente ») |
| POST | `/api/v1/walk-ins` (patient sans RDV → salle d’attente) | secrétariat, médecin (sa file) |
| GET/POST | `/api/v1/me/family` · POST `/me/family/link` · DELETE `/me/family/:patientId` | patient (compte famille) |
| POST/DELETE | `/api/v1/patients/:id/guardians[/:userId]` (rattachement au guichet) | personnel |
| GET/PUT | `/api/v1/patients/:id/medical-profile` | **médecin**, patient (soi et ses proches) |
| GET | `/api/v1/patients/:id/appointments` (historique des visites, paginé) | personnel |
| GET | `/api/v1/public/doctors` · `/public/doctors/:id/services` · `/public/doctors/:id/slots` (paginés) | **sans compte** |
| GET · POST | `/api/v1/appointment-actions?token=` · `/appointment-actions` (boutons de l'email de rappel) | **sans compte** (lien signé) |
| GET | `/api/v1/appointments/:id/reminders` (suivi des rappels) | personnel |
| GET · POST | `/api/v1/patient-link-requests` (paginé) · `/:id/approve` · `/:id/reject` · POST `/patients/:id/link-requests` | personnel |
| POST | `/api/v1/patients/:id/invitations` (code d’activation de l’app) | personnel |
| POST | `/api/v1/auth/claim` (activer son compte avec le code) | public |
| GET | `/api/v1/queue?doctorId=` (file du jour) | personnel (médecin : sa file) |
| GET | `/api/v1/appointments/:id/queue-position` | propriétaire, personnel |
| GET | `/health/live` · `/health/ready` | public |

**Pagination** par curseur (keyset) : `?limit=20&cursor=…` renvoie `{ data, page: { limit, nextCursor, hasMore } }`.
**Toutes les listes sont paginées** (patients, médecins, soins, créneaux, RDV, agenda, historique, comptes, rapprochements, routes publiques), avec un `limit` maximal de 100. Seules exceptions, des listes **bornées par construction** et plafonnées en SQL : les proches d'un compte (10 au maximum), la file du jour (500 au maximum) et les créneaux alternatifs (3).
Le coût reste constant quelle que soit la page, et le curseur est opaque et revalidé.

## Réservation concurrente

Trois niveaux de protection, détaillés dans [`booking.service.ts`](apps/api/src/modules/booking/booking.service.ts) :

1. **Redis** : pré-réservation TTL quand le patient sélectionne un créneau. C'est une aide UX : si Redis tombe, la réservation continue.
2. **`SELECT … FOR UPDATE`** + `lock_timeout` : sérialise les réservations d'un même créneau.
3. **Contraintes PostgreSQL** (`EXCLUDE` + index unique partiel) : aucune double réservation n'est possible, même avec un bug applicatif.

En cas de collision, l'API répond **409** avec les 3 créneaux libres les plus proches. Une clé d'idempotence rend
les retries réseau sûrs. Un outbox transactionnel prépare le temps réel et les rappels J-1 / H-2.

## File d'attente et temps réel

**Parcours de visite.** Il est implémenté dans [`visit-state-machine.ts`](apps/api/src/modules/visits/visit-state-machine.ts), un module pur testé sur toutes les combinaisons action × statut :

```
scheduled ─confirm─▶ confirmed ─check-in─▶ checked_in ─start─▶ in_consultation ─complete─▶ completed
     └──────────────────┴──no-show──▶ no_show            (annulation : scheduled / confirmed uniquement)
```

| Action | Rôles | Règle |
|---|---|---|
| `confirm` | patient (ses RDV), secrétariat, médecin (son agenda) | RDV futur |
| `check-in` | secrétariat, médecin (son agenda) | le jour du RDV, dans le fuseau du médecin |
| `start` / `complete` | médecin (son agenda) | un seul patient en consultation par médecin |
| `no-show` | secrétariat, médecin (son agenda) | pas avant l'heure du RDV |

Chaque transition s'exécute dans **une seule transaction**, qui :
- verrouille la ligne du RDV ;
- contrôle la version (`expectedVersion` optionnel → 409 `STALE_VERSION`) ;
- applique la machine à états ;
- écrit l'historique et l'événement outbox.

La base garantit en plus :
- l'horodatage obligatoire de chaque statut et une chronologie cohérente ;
- **une seule consultation en cours par médecin** (index unique, testé en concurrence) ;
- un historique `appointment_status_changes` **en ajout seul** (trigger).

**File du jour.** `GET /api/v1/queue?doctorId=` renvoie la consultation en cours, la salle d'attente dans l'ordre d'appel conseillé (avec la position et le groupe) et les patients attendus (retards signalés). L'ordre suit la pratique des cabinets :

1. `due` : patients sur RDV dont l'heure est arrivée, par heure de RDV ;
2. `walk_in` : patients **sans RDV**, par ordre d'arrivée. Ils passent dans les trous (absences, retards), ce qui correspond à l'option « venez et attendez un désistement » proposée à l'accueil ;
3. `early` : patients arrivés en avance, qui attendent leur heure.

Le médecin reste libre d'appeler un autre patient. Le patient obtient sa place avec `GET /appointments/:id/queue-position`.

**Temps réel.** Socket.io sur `/api/socket.io`, contrat dans [`realtime.ts`](packages/shared/src/schemas/realtime.ts) :
- Authentification par le cookie httpOnly de session (ou `auth.token` pour un client natif). La connexion est coupée à l'expiration du jeton (événement `session.expired`).
- **Origin vérifiée** avant la mise à niveau WebSocket, contre le *Cross-Site WebSocket Hijacking*.
- Salles : un patient reçoit uniquement ses propres RDV ; un médecin reçoit son agenda ; le secrétariat émet `subscribe { doctorId }` (50 agendas maximum par connexion).
- Événements : `appointment.booked`, `appointment.cancelled`, `appointment.status_changed`.
- Livraison **au moins une fois** : dédupliquer par `id`, comparer `data.version`.
- Le relais de l'outbox lit les événements avec `FOR UPDATE SKIP LOCKED`, sans doublon même avec plusieurs instances. L'adaptateur Redis relie les instances entre elles, et les événements publiés sont purgés après `OUTBOX_RETENTION_DAYS`.

## Patients sans compte, walk-in, inscription et rapprochement des dossiers

**Principe : le dossier patient appartient au cabinet, le compte appartient au patient.** Ce sont deux entités
séparées (`patients` ≠ `users`), ce qui permet de servir tout le monde.

- **Patients sans smartphone ou âgés.** Le secrétariat crée le dossier et gère tout au guichet. Ces patients n'ont jamais besoin de l'app.
- **Walk-in (sans rendez-vous).** `POST /api/v1/walk-ins` crée une visite **sans créneau**, directement en salle d'attente :
  - elle passe après les patients dont l'heure de RDV est arrivée, et avant ceux arrivés en avance (voir « File du jour ») ;
  - elle n'occupe pas l'agenda, car c'est la file qui la gère ;
  - la base garantit qu'un patient n'est **qu'une fois** en file (index unique) ;
  - un patient reparti sans consulter est clôturé par le personnel, et pourra revenir.
- **Consulter sans compte.** Un patient, même éloigné, voit les médecins, les soins réservables en ligne avec leur prix et les créneaux libres (`/api/v1/public/...`). Un compte n'est demandé **que pour réserver**.
- **Inscription libre, sans code.** `POST /auth/register` : le patient réserve immédiatement.
- **Patient déjà venu au cabinet : rapprochement automatique.** À l'inscription (ou à l'ajout d'un proche), le système cherche un dossier historique **sans compte** portant les mêmes nom, prénom et date de naissance, sans tenir compte de la casse. Il crée alors une demande pour le secrétariat (`GET /patient-link-requests`).
  - **Rien n'est révélé** à la personne qui s'inscrit : la réponse est identique, car savoir que « Mme X est patiente ici » est déjà une donnée de santé.
  - Le secrétariat vérifie l'identité (au guichet, ou par téléphone) puis **valide** (`/approve`). La fusion se fait en une transaction, tout ou rien : RDV, proches, profil médical (union sans perte) et compte rejoignent le dossier historique. Le dossier créé par l'app est **archivé, jamais supprimé** (`merged_into`). La session du patient se met à jour automatiquement.
  - Deux RDV en conflit entre les dossiers : refus explicite, rien n'est modifié.
  - Un rapprochement non détecté (prénom écrit autrement) peut être signalé par le secrétariat (`POST /patients/:id/link-requests`).
  - Pas de rattachement automatique par téléphone : une famille partage un numéro, et les numéros sont recyclés.
- **Code d'activation (optionnel).** `POST /patients/:id/invitations` puis `POST /auth/claim` ou `POST /me/family/link`. Il sert à rattacher sans attendre la validation (par exemple, le code est remis au guichet). Le code est stocké haché, à usage unique, expire en 7 jours, et se bloque après 5 dates de naissance erronées.

## Scénarios réels couverts

| Scénario | Comportement |
|---|---|
| **Nouveau patient, même éloigné** | consulte médecins, soins, prix et créneaux **sans compte**, puis s'inscrit librement et réserve |
| **Patient déjà venu qui s'inscrit** | dossier historique détecté automatiquement ; un clic du secrétariat rattache tout son historique |
| **Une secrétaire quitte le cabinet** | le médecin titulaire désactive son compte (« Équipe ») : accès coupé **immédiatement** sur tous ses appareils, connexions temps réel comprises |
| **Patient déjà suivi, contrôle fixé par le médecin** | le personnel réserve avec `followUpOfId` : le contrôle reste rattaché à la visite d'origine (même patient, visite réalisée) |
| **Famille** (parent + enfants, enfant adulte + parent âgé) | un compte gère les dossiers de ses proches (10 au maximum). Chaque proche garde **son** dossier, ses RDV, son historique et son profil médical. Le titulaire réserve pour chacun (`patientId`), voit tous les RDV de la famille et reçoit leurs notifications en temps réel |
| Même enfant sur deux créneaux qui se chevauchent | refusé : « Yasmine a déjà un rendez-vous sur cet horaire. Choisissez un autre créneau ou un autre membre de la famille. » |
| Deux enfants sur le même créneau | le second reçoit les créneaux libres les plus proches |
| Limite de RDV à venir | par personne, avec un message nominatif (« Yasmine a déjà 3 rendez-vous à venir… ») |
| **Walk-in** | l'accueil propose de prendre un RDV, ou d'attendre un désistement (`POST /walk-ins`, groupe `walk_in`) |
| **Annulation par le patient** | le créneau redevient réservable immédiatement. Les patients et le personnel qui consultent l'agenda le voient en direct (`watch_availability` → `slot.availability`, sans donnée personnelle) |
| **Soins du médecin** | chaque médecin gère **ses** soins et leurs prix (`POST /appointment-types`), en plus des motifs communs du cabinet (ex. « Première consultation »). Un soin d'un autre médecin est refusé (`TYPE_NOT_OFFERED`) |
| **Profil médical** | groupe sanguin, allergies, maladies chroniques, traitements en cours, opérations, contact d'urgence, notes. Renseigné par le patient (ou le parent) et par le **médecin**. **Chaque modification est tracée** (champs, auteur, rôle, date), sans recopier les valeurs |
| **Historique d'un patient** | le cabinet consulte toutes ses visites (`GET /patients/:id/appointments`, paginé) |
| **Tout comptabilisé au cabinet** | une seule base : tout ce qui est fait dans l'app apparaît immédiatement au guichet. La caisse viendra s'y brancher |

**Confidentialité (secret médical) :** le profil médical est réservé au **médecin** et au patient (ou au proche qui gère son dossier). Le secrétariat (personnel qui change) reçoit un **403**, et chaque refus est journalisé. Il garde l'accès à l'administratif : identité, coordonnées, RDV, file d'attente. La règle est centralisée dans [`patient-access.ts`](apps/api/src/modules/family/patient-access.ts).

**Révocation immédiate des sessions :** un jeton d'accès (JWT) reste normalement valide 15 min. À la désactivation d'un compte (ou au rapprochement de dossiers), l'instant de révocation est enregistré dans Redis et vérifié à chaque requête (~1 ms). Les WebSockets de toutes les instances sont coupés par pub/sub, et les refresh tokens sont révoqués en base. Si Redis est indisponible, la vérification est ignorée (journalisée) et l'accès s'éteint au plus tard à l'expiration du jeton.

**Anti-accaparement.** En ligne, un patient a au plus `BOOKING_MAX_ACTIVE_PER_PATIENT` RDV à venir (3 par défaut, sans limite pour le secrétariat). Les réservations d'un même patient sont sérialisées (verrou sur son dossier) : 5 réservations simultanées donnent exactement 3 RDV.

## Rappels J-1 / H-2 par email et notification push

**Planification.** Les rappels sont créés **dans la même transaction que la réservation** (J-1 et H-2, uniquement ceux encore à venir), et annulés avec le RDV. Un walk-in n'en reçoit pas, puisqu'il est déjà là.

**Envoi** (worker [`reminder-dispatcher.ts`](apps/api/src/modules/reminders/reminder-dispatcher.ts), toutes les 30 s) :
- Réservation par lot avec **bail** (`FOR UPDATE SKIP LOCKED`) : plusieurs serveurs, aucun doublon concurrent. Un worker arrêté en plein envoi rend la main à l'expiration de son bail.
- Le RDV est **revérifié au moment d'envoyer** : s'il est annulé ou si le patient est déjà arrivé, rien n'est envoyé (`appointment_inactive`) ; s'il a déjà commencé, le rappel est abandonné (`too_late`).
- **Destinataires** : le compte du patient, les **proches qui gèrent son dossier** (le papa reçoit le rappel au prénom de son enfant) et l'email noté au guichet, sans doublon. **Un email par destinataire**. Sans adresse : `no_recipient`.
- **Panne SMTP** : nouvel essai après 1, 2, 4, 8 min, puis abandon (`failed`) au 5e échec, l'erreur étant conservée. Un destinataire refusé n'empêche pas les autres.
- Heure affichée dans le **fuseau du cabinet** ; « aujourd'hui » et « demain » sont calculés sur le calendrier local.
- Les journaux ne contiennent **ni adresse email ni lien**, seulement des identifiants.

**Boutons de l'email « Confirmer » / « Annuler ».** Le lien ouvre une **page de l'application** (`APP_PUBLIC_URL/rendez-vous/action?token=…`). Il n'agit jamais directement, car les antivirus de messagerie « cliquent » sur les liens pour les analyser.
- `GET /api/v1/appointment-actions?token=` : récapitulatif en lecture seule.
- `POST /api/v1/appointment-actions` : l'action, appliquée au clic sur le bouton de la page.
- Les jetons sont signés avec un **secret dédié** et une audience propre (un jeton de session n'est jamais accepté comme lien). Chacun porte **un** RDV et **une** action, et expire au début du RDV. Les actions sont idempotentes : un second clic répond « déjà fait ».
- Les règles appliquées sont celles de l'application : machine à états pour la confirmation, règle d'annulation du patient. Un créneau annulé redevient réservable immédiatement.

**Suivi** pour le secrétariat : `GET /api/v1/appointments/:id/reminders` (envoyé, à quelle heure, combien de destinataires, ou pourquoi non envoyé).

**En développement**, tous les emails arrivent dans **Mailpit** : http://localhost:8025 (rien ne part sur Internet). En production, renseignez un fournisseur SMTP (`SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`).

### Notifications push (Expo)

Le même rappel part **aussi** en notification sur les téléphones (service Expo, derrière un port `PushSender` remplaçable).
- **Appareils** : l'application enregistre son jeton après connexion (`PUT /api/v1/me/push-tokens`, idempotent) et le retire à la déconnexion (`POST /api/v1/me/push-tokens/unregister`). 10 appareils actifs maximum par compte. Un jeton réutilisé sur un autre compte (téléphone revendu) change de propriétaire.
- **Destinataires** : les appareils du patient et des **proches qui gèrent son dossier**. Comptes désactivés exclus.
- **Confidentialité** : la notification s'affiche sur l'écran verrouillé. Elle contient le prénom, le jour, l'heure et le médecin, **jamais le motif**. Les boutons « Confirmer / Annuler » sont gérés par l'application, qui appelle l'API authentifiée : aucun secret dans la notification.
- **Multi-canal** : un canal qui aboutit suffit (`emailRecipients` et `pushRecipients` sont visibles dans le suivi). Si Expo est en panne mais que l'email est parti, pas de renvoi (pas de doublon). Si les deux échouent, nouvel essai comme pour l'email.
- **Appareils désinstallés** : signalés par Expo à l'envoi ou dans l'accusé de réception (lu 15 min après l'envoi). L'appareil est alors désactivé et n'est plus sollicité.
- `PUSH_ENABLED=false` coupe ce canal sans toucher à l'email. `EXPO_ACCESS_TOKEN` est optionnel (sécurité renforcée Expo).
- **Application mobile** : le téléphone demande l'autorisation après la connexion, crée le canal Android « Rappels de rendez-vous » et propose le bouton « Confirmer ma présence ». Expo Go ne reçoit pas les notifications distantes : il faut une version de développement (`eas build --profile development`, voir `apps/mobile/eas.json`) après `eas init` (identifiant du projet EAS) et l'envoi de la clé FCM Android à EAS.

## Sauvegardes automatiques

Le service `backup` (production) sauvegarde chaque nuit la base et les documents des patients. Les fichiers sont **chiffrés pour une clé publique** (age) : le serveur ne peut pas relire ses propres sauvegardes. Ils sont conservés 14 jours, et le service est signalé « unhealthy » si la dernière sauvegarde réussie a plus de 26 h. La mise en place de la clé, la copie hors site et la restauration (`backup/restore.sh`) sont décrites dans [backup/README.md](backup/README.md).

## Ordonnance : médicaments du Maroc et alerte allergie

- **Saisie automatique** : dans le champ « Médicament », taper le début du nom commercial, de la DCI ou de la forme (« amox 500 », « doliprane sirop ») propose les médicaments commercialisés au Maroc ; le choix remplit le nom, la forme et le dosage. Un produit absent de la liste s'écrit en entier.
- **Alerte allergie** : les allergies notées au dossier de santé s'affichent en tête de l'ordonnance, et un message rouge apparaît sous une ligne de la même substance (nom commercial ou DCI), de la même famille (pénicillines, céphalosporines, AINS et aspirine, sulfamides, macrolides, quinolones, cyclines, aminosides, produits iodés) ou en cas d'allergie croisée connue (pénicilline et céphalosporine). C'est une aide : elle ne bloque pas l'enregistrement.
- **Source des données** : « Référentiel des médicaments » de la CNOPS, publié sur [data.gov.ma](https://data.gov.ma/data/dataset/referentiel-des-medicaments) (mise à jour du 18/12/2017), sous licence [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). Extrait compact sans les prix dans `apps/web/src/features/medications/cnops-medications.json`, chargé seulement à l'ouverture d'une ordonnance et cherché sur le poste (aucune requête réseau). Les médicaments arrivés depuis 2017 ne sont pas dans la liste : ils s'écrivent à la main.

## Surveillance : être prévenu quand quelque chose plante

En production, personne n'a besoin de regarder le serveur : il prévient par email `ALERT_EMAIL_TO`.

- **Erreur inattendue de l'API** (réponse 500) : l'API envoie un email tout de suite, puis regroupe les suivantes (au plus un message toutes les 30 minutes). Le message donne la route, le type d'erreur et l'identifiant de requête à retrouver dans les journaux ; jamais de donnée de patient.
- **Service `watchdog`** (même image que l'API, `node dist/watchdog.js`) : chaque minute, il vérifie que l'API répond (base et Redis compris, `/health/ready`), que Nginx répond, que la sauvegarde de la nuit a moins de 26 h et qu'il reste au moins 10 % de place sur le disque des sauvegardes. Après 3 échecs de suite, il envoie « Problème : … » avec la cause et quoi faire, puis un rappel toutes les 6 h tant que ça dure, et « Rétabli : … » quand tout revient.
- **Serveur entièrement arrêté** (coupure de courant, machine en panne) : il ne peut plus rien envoyer lui-même. Renseigner `HEARTBEAT_URL` avec l'adresse d'un service externe de type « dead man's switch » (healthchecks.io a une offre gratuite) : le watchdog l'appelle à chaque tour réussi et ce service prévient quand les appels cessent.

## Test de charge

```bash
pnpm db:up && pnpm --filter @cura/api load:test     # base de TEST uniquement (garde-fou)
```

Le test vérifie après chaque scénario qu'il n'y a **aucune erreur serveur et aucune double réservation**. Mesures sur un poste de développement Windows avec Docker Desktop (API, PostgreSQL et Redis sur la même machine, pool de 25 connexions). Elles sont indicatives : elles servent à voir la **tendance**, pas une capacité de production.

| Scénario | Résultat |
|---|---|
| Ruée : 200 patients sur 20 créneaux, simultanément | 20 × 201, 180 × 409 avec alternatives, 0 erreur, 0 double réservation |
| Même client × 5 : 50 patients × 5 réservations simultanées | exactement 3 RDV par patient, 0 erreur |
| Charge mixte, concurrence 1 → 25 | p95 de 44 à 113 ms, débit qui monte jusqu'à environ 500 req/s |
| Charge mixte, concurrence 50 → 100 | débit plafonné (~500 req/s), p95 de 207 à 402 ms, requêtes en attente de connexion |

**Lecture :** jusqu'à environ 25 requêtes simultanées, le système monte en débit sans attente. Au-delà, le **pool PostgreSQL est le goulot**. La latence augmente alors proportionnellement, sans erreur ni incohérence : le système se dégrade proprement. Pour un cabinet, c'est une marge très large. Pour un réseau de cabinets, les leviers sont : plusieurs instances de l'API (déjà compatibles grâce au relais et à l'adaptateur Redis), PgBouncer, un pool plus grand, et un cache Redis sur les lectures de disponibilités. La ruée est plus lente (p50 ~1,5 s), car chaque perdant calcule ses alternatives pendant que 200 requêtes se disputent 25 connexions.

## Tests

```bash
pnpm db:up                           # postgres-test + redis-test doivent tourner
pnpm --filter @cura/api test         # unitaires + intégration
pnpm --filter @cura/api test:unit    # sans Docker
pnpm --filter @cura/web test         # application cabinet (sans Docker ni réseau)
pnpm --filter @cura/web lint         # ESLint (règles des hooks React) ; format : prettier
```

**Application cabinet** : 95 tests. Chacun monte l'application réelle (routes, gardes, coquille) face à une API
simulée (MSW, toute requête non prévue fait échouer le test) et un socket simulé : connexion et rôles, file
d'attente en direct, conflits de version, réservation avec alternatives, recherche et pagination, profil
médical réservé au médecin, rapprochement, tarifs en dirhams, génération de créneaux, gestion du personnel,
règles de validation partagées, dates aux changements d'heure.

**API** : 458 tests (97 % des lignes couvertes, `pnpm --filter @cura/api test:coverage`), dont :
- 50 réservations simultanées sur le même créneau : exactement 1 gagnant ;
- rejeu idempotent ;
- rotation et vol de refresh token ;
- CSRF, RBAC, XSS, rate limiting, en-têtes de sécurité ;
- pagination sur 45 patients sans doublon ;
- contrat Zod ⇄ PostgreSQL ;
- réversibilité des migrations et détection de modification ;
- chaque route testée pour chaque rôle et chaque règle métier (créneau bloqué, délai de prévenance, motif trop long…) ;
- résilience : base indisponible (500 sans fuite, health 503), verrou bloqué (409 au lieu d’une attente infinie) ;
- parcours de visite (35 combinaisons action × statut), un seul patient en consultation même en concurrence ;
- temps réel de bout en bout (vraies connexions WebSocket) : authentification, Origin, isolation des salles, expiration de session, relais multi-instance sans doublon ;
- 5 réservations simultanées d’un même client (limite tenue), walk-ins (double clic, file unique), activation par code (force brute, usage unique, activation concurrente) ;
- rappels par email : planification, destinataires (famille, guichet), pannes SMTP et reprises, bail expiré, deux workers en parallèle, boutons « Confirmer / Annuler » (idempotence, liens expirés ou falsifiés), vrai client SMTP ;
- notifications push : appareils (propriété, limite, réattribution), famille, appareils désinstallés (à l'envoi et par accusé), panne d'un ou des deux canaux, client Expo contre un faux serveur HTTP.

### Intégration continue

Le workflow [`.github/workflows/ci.yml`](.github/workflows/ci.yml) tourne à chaque push et pull request :
- **typecheck et tous les tests** sur les conteneurs `postgres-test` et `redis-test` de `docker-compose.yml` (même configuration qu'en local, sans secret réel) ;
- application cabinet : **lint, format, tests et build** de production ;
- **construction des images Docker** (API, Nginx + application) et **vérification de la configuration Nginx** (`nginx -t`).

## Feuille de route

- [x] File d'attente live et agenda temps réel (Socket.io, relais de l'outbox)
- [ ] Caisse et facturation (tables prêtes : numérotation sans trou, factures immuables)
- [x] Rappels J-1 / H-2 par email (confirmation / annulation depuis l'email)
- [x] Notifications push (Expo) en complément de l'email
- [x] Application cabinet (React + Vite)
- [x] Application mobile patient (Expo)
- [x] Sauvegardes automatiques chiffrées (base et documents)
- [x] Journal d'activité de l'équipe (remplaçant distinct du titulaire)
- [x] CI GitHub Actions : typecheck et tous les tests à chaque push

## Postman

La collection [`postman/collections/Cura API`](postman/collections/Cura%20API) couvre toutes les routes.
- La session passe par le gestionnaire de cookies de Postman : rien à copier à la main.
- Le jeton CSRF est ajouté automatiquement aux requêtes POST/PATCH.
- Les identifiants (`doctor_id`, `slot_id`…) sont enregistrés par les requêtes qui les créent.

Ordre conseillé : installation du cabinet (`/installation`) → Login (médecin titulaire) → Create appointment type → Generate slots →
Register patient → List available slots → Book appointment.
