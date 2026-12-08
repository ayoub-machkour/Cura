import { defineConfig, devices } from '@playwright/test';

/**
 * Tests de bout en bout dans un VRAI navigateur, contre la vraie stack, mais ISOLÉE :
 *   pnpm e2e    (à la racine : pile docker-compose.e2e.yml vide sur :18081, démo, tests, arrêt)
 * Jamais contre la pile de développement (:8080) : les tests créent des patients et des soins.
 *
 * Connexion une seule fois par rôle (projet « setup ») : la limite anti force brute du login
 * n'est jamais atteinte, et chaque test démarre déjà connecté.
 *
 * Navigateur : Chromium en CI (Linux) ; en local, Microsoft Edge déjà installé sous Windows
 * (moteur Chromium, aucun téléchargement). Remplaçable : E2E_CHANNEL=chromium|chrome|msedge.
 */
const channel = process.env.E2E_CHANNEL ?? (process.env.CI ? 'chromium' : 'msedge');

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'e2e/.results',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  // En CI, « github » transforme chaque échec en annotation visible sur la page du workflow.
  reporter: process.env.CI ? [['list'], ['github'], ['html', { open: 'never', outputFolder: 'e2e/.report' }]] : 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:18081',
    locale: 'fr-FR',
    timezoneId: 'Africa/Casablanca',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    channel,
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    { name: 'chromium', use: { ...devices['Desktop Chrome'], channel }, dependencies: ['setup'] },
  ],
});
