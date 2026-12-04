# Logo de l'application

Même logo que le favicon de l'application cabinet (`apps/web/public/favicon.svg`) : carré arrondi vert `#0F766E`, croix blanche.

| Source | Fichier généré | Usage |
|---|---|---|
| `icon.svg` | `assets/icon.png` | icône iOS (le système arrondit les coins) |
| `adaptive-foreground.svg` | `assets/android-icon-foreground.png`, `assets/android-icon-monochrome.png` | icône adaptative Android : la croix, centrée dans la zone visible ; fond vert uni (`app.json`) |
| `splash.svg` | `assets/splash-icon.png` | écran de lancement (marge : Android 12+ l'affiche dans un cercle) |
| `logo.svg` | `assets/brand/logo.png`, `assets/favicon.png` | logo animé au démarrage, favicon |

Régénérer après une modification d'un SVG : `pnpm --filter @cura/mobile icons` (Docker requis).
